import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

import type { ICopyFilesArguments } from './commandLine';
import { greenLog, redLog, yellowLog } from './consoleColor';
import {
  type CppCodeSource,
  type CppCodeSources,
  defaultUris,
  type ExtensionGroups,
  findDefaultSource,
  getCppCode,
  routeName
} from './cppCode';
import { getIdentifierCollisionError, getSizeBudgetExceededError, type IdentifierCollision } from './errorMessages';
import { getFiles } from './file';

const MIME_TYPES: Record<string, string> = {
  html: 'text/html',
  htm: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
  mjs: 'text/javascript',
  json: 'application/json',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  webp: 'image/webp',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  eot: 'application/vnd.ms-fontobject',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  mp4: 'video/mp4',
  webm: 'video/webm',
  ogg: 'audio/ogg',
  txt: 'text/plain',
  xml: 'application/xml',
  pdf: 'application/pdf',
  map: 'application/json',
  wasm: 'application/wasm',
  webmanifest: 'application/manifest+json',
  avif: 'image/avif',
  csv: 'text/csv',
  md: 'text/markdown'
};

const mimeLookup = (filename: string): string | false => {
  const extension = path.extname(filename).slice(1).toLowerCase();
  return MIME_TYPES[extension] ?? false;
};

// Compression thresholds
const GZIP_MIN_SIZE = 1024;
const GZIP_MIN_REDUCTION_RATIO = 0.85;

type ProcessingSummary = {
  filecount: number;
  size: number;
  gzipsize: number;
};

const shouldUseGzip = (originalSize: number, compressedSize: number): boolean =>
  originalSize > GZIP_MIN_SIZE && compressedSize < originalSize * GZIP_MIN_REDUCTION_RATIO;

const calculateCompressionRatio = (originalSize: number, compressedSize: number): number =>
  Math.round((compressedSize / originalSize) * 100);

const formatCompressionLog = (
  filename: string,
  padding: string,
  originalSize: number,
  compressedSize: number,
  isGzipUsed: boolean
): string => {
  const ratio = calculateCompressionRatio(originalSize, compressedSize);
  const sizeInfo = `(${originalSize} -> ${compressedSize} = ${ratio}%)`;

  if (isGzipUsed) return greenLog(` [${filename}] ${padding} ✓ gzip used ${sizeInfo}`);

  const tooSmall = originalSize <= GZIP_MIN_SIZE ? '(too small) ' : '';
  return yellowLog(` [${filename}] ${padding} x gzip unused ${tooSmall}${sizeInfo}`);
};

const formatSize = (bytes: number): string => {
  return bytes < 1024 ? `${bytes}B` : `${Math.round(bytes / 1024)}kB`;
};

const formatSizePrecise = (bytes: number): string => {
  return bytes < 1024 ? `${bytes}B` : `${(bytes / 1024).toFixed(1)}kB`;
};

/**
Sanitize a filename into a C++ identifier. Letters, digits and '_' survive; every
other character becomes '_'. A leading digit gets a '_' prefix.
*/
const toDataName = (filename: string): string => {
  const dataname = filename.replace(/\\/g, '/').replace(/\W/g, '_');
  return /^\d/.test(dataname) ? '_' + dataname : dataname;
};

/**
Group filenames that sanitize to the same C++ identifier. Compared case-insensitively,
because the generated header also emits uppercased symbols (defines, ESP-IDF handlers).
*/
const findIdentifierCollisions = (datanames: ReadonlyMap<string, string>): IdentifierCollision[] => {
  const byIdentifier = new Map<string, IdentifierCollision>();
  for (const [filename, identifier] of datanames) {
    const key = identifier.toUpperCase();
    const collision = byIdentifier.get(key);
    if (collision) collision.files.push(filename);
    else byIdentifier.set(key, { identifier, files: [filename] });
  }

  return byIdentifier
    .values()
    .filter((c) => c.files.length > 1)
    .toArray();
};

const createSourceEntry = (
  filename: string,
  dataname: string,
  content: Buffer,
  contentGzip: Buffer,
  mimeType: string,
  sha256: string,
  isGzip: boolean
): CppCodeSource => ({
  filename,
  dataname,
  datanameUpperCase: dataname.toUpperCase(),
  content,
  contentGzip: isGzip ? contentGzip : content,
  isGzip,
  mime: mimeType,
  sha256
});

// The extension becomes part of a define name, so it is sanitized like a data name
const updateExtensionGroup = (filesByExtension: ExtensionGroups, extension: string): void => {
  const identifier = extension.replace(/\W/g, '_');
  const group = filesByExtension.find((fe) => fe.extension === identifier);
  if (group) group.count += 1;
  else filesByExtension.push({ extension: identifier, count: 1 });
};

const sizeCellFor = (s: CppCodeSource): string => {
  const orig = formatSize(s.content.length);
  return s.isGzip ? `${orig} → ${formatSize(s.contentGzip.length)}` : orig;
};

// Column widths come from a reduce, not `Math.max(...array)`: spreading into a call blows V8's
// argument limit and throws RangeError once the list is long enough, which a large dist can reach.
const maxLength = <T>(items: readonly T[], select: (item: T) => string, initial = 0): number =>
  items.reduce((longest, item) => Math.max(longest, select(item).length), initial);

const formatDryRunRoutes = (
  sources: CppCodeSources,
  engine: 'psychic' | 'async' | 'espidf' | 'webserver',
  basePath: string,
  isSpa: boolean
): string => {
  if (sources.length === 0) return '  (no files)';

  const defaultSource = findDefaultSource(sources);

  type RouteRow = { url: string; mime: string; sizeCell: string; tag: string };
  const spaUrl = engine === 'psychic' && basePath ? `${basePath}/*` : '(SPA catch-all)';
  const rows: RouteRow[] = [
    ...(defaultSource
      ? defaultUris(engine, basePath).map((url) => ({
          url,
          mime: defaultSource.mime,
          sizeCell: sizeCellFor(defaultSource),
          tag: '[default]'
        }))
      : []),
    ...sources.map((source) => ({
      url: `${basePath}/${routeName(engine, source.filename)}`,
      mime: source.mime,
      sizeCell: sizeCellFor(source),
      tag: source.isGzip ? '' : '[no gzip]'
    })),
    ...(isSpa && defaultSource
      ? [{ url: spaUrl, mime: defaultSource.mime, sizeCell: '', tag: '[SPA catch-all → index.html]' }]
      : [])
  ];

  const urlWidth = maxLength(rows, (r) => r.url);
  const mimeWidth = maxLength(rows, (r) => r.mime);
  const sizeWidth = maxLength(rows, (r) => r.sizeCell);

  return rows
    .map((r) => {
      const tagPart = r.tag ? `  ${r.tag}` : '';
      return `  GET ${r.url.padEnd(urlWidth)}  ${r.mime.padEnd(mimeWidth)}  ${r.sizeCell.padEnd(sizeWidth)}${tagPart}`.trimEnd();
    })
    .join('\n');
};

const formatAnalyzeTable = (
  sources: CppCodeSources,
  summary: ProcessingSummary,
  maxSize: number | undefined,
  maxGzipSize: number | undefined
): string => {
  type Row = { file: string; orig: string; gzip: string; tag: string };
  const rows: Row[] = sources.map((s) => ({
    file: s.filename,
    orig: formatSizePrecise(s.content.length),
    gzip: formatSizePrecise(s.isGzip ? s.contentGzip.length : s.content.length),
    tag: s.isGzip ? '' : '[no gzip]'
  }));

  const fileWidth = maxLength(rows, (r) => r.file, Math.max(4, 'Total'.length));
  const origWidth = maxLength(rows, (r) => r.orig, Math.max(8, formatSizePrecise(summary.size).length));
  const gzipWidth = maxLength(rows, (r) => r.gzip, Math.max(8, formatSizePrecise(summary.gzipsize).length));

  const separator = `${'─'.repeat(fileWidth)}  ${'─'.repeat(origWidth)}  ${'─'.repeat(gzipWidth)}`;
  const header = `${'File'.padEnd(fileWidth)}  ${'Original'.padEnd(origWidth)}  ${'Gzip'.padEnd(gzipWidth)}`;

  const dataRows = rows.map((r) => {
    const tagPart = r.tag ? `  ${r.tag}` : '';
    return `${r.file.padEnd(fileWidth)}  ${r.orig.padEnd(origWidth)}  ${r.gzip.padEnd(gzipWidth)}${tagPart}`.trimEnd();
  });

  const totalOrig = formatSizePrecise(summary.size);
  const totalGzip = formatSizePrecise(summary.gzipsize);
  const totalRow = `${'Total'.padEnd(fileWidth)}  ${totalOrig.padEnd(origWidth)}  ${totalGzip.padEnd(gzipWidth)}`;

  const lines = [header, separator, ...dataRows, separator, totalRow];

  if (maxSize !== undefined) {
    const isPass = summary.size <= maxSize;
    const budgetRow = `${'Budget (maxsize)'.padEnd(fileWidth)}  ${formatSizePrecise(maxSize).padEnd(origWidth)}  ${'-'.padEnd(gzipWidth)}  ${isPass ? '✓ PASS' : '✗ FAIL'}`;
    lines.push(budgetRow);
  }

  if (maxGzipSize !== undefined) {
    const isPass = summary.gzipsize <= maxGzipSize;
    const budgetRow = `${'Budget (maxgzipsize)'.padEnd(fileWidth)}  ${'-'.padEnd(origWidth)}  ${formatSizePrecise(maxGzipSize).padEnd(gzipWidth)}  ${isPass ? '✓ PASS' : '✗ FAIL'}`;
    lines.push(budgetRow);
  }

  return lines.join('\n');
};

export type PreviousManifestFile = { path: string; size: number; sha256?: string };

export class OverBudgetError extends Error {
  override readonly name = 'OverBudgetError';

  constructor() {
    super('Over budget in analyze mode');
  }
}

const formatChangeSummary = (sources: CppCodeSources, previousFiles: PreviousManifestFile[]): string => {
  const previousMap = new Map(previousFiles.map((f) => [f.path, f]));
  const currentMap = new Map(sources.map((s) => [s.filename, s]));

  const added: CppCodeSource[] = [];
  const removed: PreviousManifestFile[] = [];
  const modified: Array<{ source: CppCodeSource; previousSize: number }> = [];

  for (const source of sources) {
    const previous = previousMap.get(source.filename);
    if (!previous) added.push(source);
    else if (previous.sha256 ? previous.sha256 !== source.sha256 : previous.size !== source.content.length)
      modified.push({ source, previousSize: previous.size });
  }

  for (const previous of previousFiles) if (!currentMap.has(previous.path)) removed.push(previous);

  if (added.length === 0 && removed.length === 0 && modified.length === 0) return 'Change summary: (no changes)';

  const allNames = [
    ...added.map((s) => s.filename),
    ...removed.map((f) => f.path),
    ...modified.map((m) => m.source.filename)
  ];
  const nameWidth = maxLength(allNames, (n) => n);

  const lines: string[] = ['Change summary:'];

  for (const source of added)
    lines.push(greenLog(`  + ${source.filename.padEnd(nameWidth)}  ${formatSizePrecise(source.content.length)}`));

  for (const { source, previousSize } of modified)
    lines.push(
      yellowLog(
        `  ~ ${source.filename.padEnd(nameWidth)}  ${formatSizePrecise(previousSize)} → ${formatSizePrecise(source.content.length)}`
      )
    );

  for (const previous of removed) lines.push(redLog(`  - ${previous.path}`));

  return lines.join('\n');
};

/**
Core processing pipeline. Throws on error; never calls process.exit.
*/
export function runPipeline(options: ICopyFilesArguments): void {
  const summary: ProcessingSummary = {
    filecount: 0,
    size: 0,
    gzipsize: 0
  };

  const sources: CppCodeSources = [];
  const filesByExtension: ExtensionGroups = [];

  const sourceLabels = { cli: 'command line', rcfile: 'RC file', vite: 'vite plugin' } as const;
  console.log(`Config source: ${sourceLabels[options.configSource]}`);
  console.log('Collecting source files');
  const files = getFiles(options);
  if (files.size === 0) throw new Error(`Directory ${options.sourcepath} is empty`);

  // One pass for everything the file names alone can answer. The datanames are reused by the
  // compression loop below, so toDataName runs once per file rather than once here and once there.
  const datanames = new Map<string, string>();
  let longestFilename = 0;
  let hasDefaultFile = false;
  for (const filename of files.keys()) {
    datanames.set(filename, toDataName(filename));
    if (filename.length > longestFilename) longestFilename = filename.length;
    if (filename === 'index.html' || filename === 'index.htm') hasDefaultFile = true;
  }

  const collisions = findIdentifierCollisions(datanames);
  if (collisions.length > 0) throw new Error(getIdentifierCollisionError(collisions));

  if (!hasDefaultFile && options.spa)
    console.warn(
      yellowLog(
        '[SvelteESP32] Warning: --spa is set but no index.html/index.htm found; catch-all will not be generated.'
      )
    );

  console.log();
  console.log('Translation to header file');

  for (const [originalFilename, fileData] of files) {
    const { content, hash: sha256 } = fileData;
    const rawMime = mimeLookup(originalFilename);
    if (!rawMime)
      console.log(
        yellowLog(
          ` [${originalFilename}] unknown MIME type for extension '${path.extname(originalFilename)}', using text/plain`
        )
      );
    const mimeType = rawMime || 'text/plain';
    summary.filecount++;

    // Normalize filename and generate data name
    const filename = originalFilename.replace(/\\/g, '/');
    const dataname = datanames.get(originalFilename)!;

    // Extract and update file extension statistics
    let extension = path.extname(filename).toUpperCase();
    if (extension.startsWith('.')) extension = extension.slice(1);
    updateExtensionGroup(filesByExtension, extension);

    // Compress content
    summary.size += content.length;
    const zipContent = gzipSync(content, { level: 9 });

    // Determine if gzip should be used
    const isUseGzip = shouldUseGzip(content.length, zipContent.length);
    summary.gzipsize += isUseGzip ? zipContent.length : content.length;

    // Create and add source entry
    sources.push(createSourceEntry(filename, dataname, content, zipContent, mimeType, sha256, isUseGzip));

    // Log compression result
    const padding = ' '.repeat(longestFilename - originalFilename.length);
    console.log(formatCompressionLog(originalFilename, padding, content.length, zipContent.length, isUseGzip));
  }

  console.log('');
  filesByExtension.sort((left, right) => left.extension.localeCompare(right.extension));

  // Analyze mode: show per-file size table and budget status, then exit
  if (options.analyze) {
    console.log(formatAnalyzeTable(sources, summary, options.maxSize, options.maxGzipSize));
    const isOverBudget =
      (options.maxSize !== undefined && summary.size > options.maxSize) ||
      (options.maxGzipSize !== undefined && summary.gzipsize > options.maxGzipSize);
    if (isOverBudget) throw new OverBudgetError();
    return;
  }

  // Size budget validation
  if (options.maxSize !== undefined && summary.size > options.maxSize)
    throw new Error(getSizeBudgetExceededError('size', options.maxSize, summary.size));

  if (options.maxGzipSize !== undefined && summary.gzipsize > options.maxGzipSize)
    throw new Error(getSizeBudgetExceededError('gzipSize', options.maxGzipSize, summary.gzipsize));

  // Dry run mode: show summary without writing
  if (options.dryRun) {
    const baseLabel = options.basePath || '(none)';
    const spaLabel = options.spa ? 'yes' : 'no';
    console.log(
      `[DRY RUN] Engine: ${options.engine} | ETag: ${options.etag} | Gzip: ${options.gzip} | Base: ${baseLabel} | SPA: ${spaLabel}`
    );
    console.log(
      `[DRY RUN] ${summary.filecount} files, ${formatSize(summary.size)} → ${formatSize(summary.gzipsize)} gzip | would write to ${options.outputfile}`
    );
    console.log('');
    console.log('[DRY RUN] Routes:');
    console.log(formatDryRunRoutes(sources, options.engine, options.basePath, options.spa ?? false));
    return;
  }

  const cppFile = getCppCode(sources, filesByExtension, options, summary);
  // Leaving an identical header alone keeps its mtime, so the firmware build has nothing to redo
  const isUnchanged = existsSync(options.outputfile) && readFileSync(options.outputfile, 'utf8') === cppFile;
  if (!isUnchanged) {
    mkdirSync(path.normalize(path.dirname(options.outputfile)), { recursive: true });
    writeFileSync(options.outputfile, cppFile, { flush: true, encoding: 'utf8' });
  }

  console.log(
    `${summary.filecount} files, ${formatSize(summary.size)} original size, ${formatSize(summary.gzipsize)} gzip size`
  );

  console.log(`${options.outputfile} ${formatSize(cppFile.length)} size${isUnchanged ? ' (unchanged)' : ''}`);

  if (!options.manifest) return;

  const manifestPath = path.join(
    path.dirname(options.outputfile),
    path.basename(options.outputfile, path.extname(options.outputfile)) + '.manifest.json'
  );

  let previousManifest: undefined | { files: PreviousManifestFile[] };
  if (existsSync(manifestPath))
    try {
      const parsed: unknown = JSON.parse(readFileSync(manifestPath, 'utf8'));
      // Valid JSON of the wrong shape (e.g. `{}` or `null`) would crash formatChangeSummary after the header was written
      if (typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { files?: unknown }).files))
        previousManifest = parsed as { files: PreviousManifestFile[] };
    } catch {
      // ignore corrupt manifest
    }

  const now = new Date();
  const manifest = {
    generated: now.toISOString(),
    engine: options.engine,
    etag: options.etag,
    gzip: options.gzip,
    filecount: summary.filecount,
    size: summary.size,
    gzipSize: summary.gzipsize,
    files: sources.map((s) => ({
      path: s.filename,
      mime: s.mime,
      size: s.content.length,
      gzipSize: s.isGzip ? s.contentGzip.length : s.content.length,
      isGzip: s.isGzip,
      sha256: s.sha256
    }))
  };
  writeFileSync(manifestPath, JSON.stringify(manifest, undefined, 2), { encoding: 'utf8' });
  console.log(`${manifestPath} manifest written`);

  if (previousManifest) console.log(formatChangeSummary(sources, previousManifest.files));
}

export {
  calculateCompressionRatio,
  createSourceEntry,
  findIdentifierCollisions,
  formatAnalyzeTable,
  formatChangeSummary,
  formatCompressionLog,
  formatDryRunRoutes,
  formatSize,
  formatSizePrecise,
  shouldUseGzip,
  toDataName,
  updateExtensionGroup
};
