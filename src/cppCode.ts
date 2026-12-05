import type { ICopyFilesArguments } from './commandLine';
import { formatConfig } from './commandLine';
import { genAsyncCpp } from './cppCodeAsync';
import { genEspIdfCpp } from './cppCodeEspIdf';
import { genPsychicCpp } from './cppCodePsychic';
import { genWebserverCpp } from './cppCodeWebserver';

export type CppCodeSource = {
  filename: string;
  dataname: string;
  datanameUpperCase: string;
  mime: string;
  content: Buffer;
  contentGzip: Buffer;
  isGzip: boolean;
  sha256: string;
};
export type CppCodeSources = CppCodeSource[];

export type ExtensionGroup = {
  extension: string;
  count: number;
};
export type ExtensionGroups = ExtensionGroup[];

export const sw = (value: string, cases: Partial<Record<'always' | 'never' | 'compiler', string>>): string =>
  cases[value as 'always' | 'never' | 'compiler'] ?? '';

// First of index.html / index.htm: exactly one file may own the default route
export const findDefaultSource = <T extends { filename: string }>(sources: readonly T[]): T | undefined =>
  sources.find((s) => s.filename === 'index.html') ?? sources.find((s) => s.filename === 'index.htm');

// Escape a value for use inside a C string literal
export const cString = (value: string): string => value.replaceAll(/["\\]/g, String.raw`\$&`);

// Percent-encode a file name the way browsers put it on the request line (WHATWG path encode set)
export const encodeRoutePath = (filename: string): string =>
  filename.replaceAll(/[^!$&-;=@-[\]_a-z|~]/gu, (character) => encodeURIComponent(character));

// ESPAsyncWebServer decodes the request path before matching; the other engines compare it as received
export const routeName = (engine: ICopyFilesArguments['engine'], filename: string): string =>
  engine === 'async' ? filename : encodeRoutePath(filename);

// The URIs that serve the default file. ESPAsyncWebServer's matcher already covers "<basePath>/";
// the other engines compare exactly, so the trailing-slash form needs a registration of its own.
export const defaultUris = (engine: ICopyFilesArguments['engine'], basePath: string): string[] => {
  if (!basePath) return ['/'];
  return engine === 'async' ? [basePath] : [basePath, `${basePath}/`];
};

export const bufferToByteString = (buffer: Buffer): string => {
  if (buffer.length === 0) return '';
  let result = buffer[0]!.toString(10);
  for (let index = 1; index < buffer.length; index++) result += ',' + buffer[index]!.toString(10);
  return result;
};

// The byte strings are deliberately NOT precomputed here: each one is ~4x the payload size, and
// genDataArrays emits only one of the two in every mode except 'compiler'. Building both up front
// meant allocating megabytes per run just to throw them away.
const transformSourceToTemplateData = (s: CppCodeSource, isDefault: boolean, effectiveCacheTime: number) => ({
  ...s,
  length: s.content.length,
  lengthGzip: s.contentGzip.length,
  isDefault,
  cacheTime: effectiveCacheTime ? { value: effectiveCacheTime } : undefined
});

export type TransformedSource = ReturnType<typeof transformSourceToTemplateData>;

export type TemplateData = {
  config: string;
  now: string;
  fileCount: string;
  fileSize: string;
  fileGzipSize: string;
  sources: TransformedSource[];
  filesByExtension: ExtensionGroups;
  etag: string;
  gzip: string;
  created: boolean | undefined;
  version: string | undefined;
  methodName: string;
  definePrefix: string;
  basePath: string;
  spa: boolean;
  spaSource: TransformedSource | undefined;
  uriHandlers: string;
  maxUriHandlers: string;
};

export const cacheCtrl = (source: TransformedSource): string =>
  source.cacheTime ? `max-age=${source.cacheTime.value}` : 'no-cache';

// Emit `body` only when ETag is on: verbatim in 'always' mode, fenced behind the ENABLE_ETAG #ifdef
// in 'compiler' mode, and not at all in 'never' mode. Top-level declarations (the etag arrays) sit at
// column 0; everything inside a handler body is indented two spaces.
export const gateEtag = (d: TemplateData, body: string, indent = '  '): string =>
  sw(d.etag, {
    always: body,
    compiler: [`${indent}#ifdef ${d.definePrefix}_ENABLE_ETAG`, body, `${indent}#endif`].join('\n')
  });

// The gzip counterpart of gateEtag. `plainBody` is empty for blocks that only exist when gzip is
// on - the Content-Encoding header - and those must not grow an #else arm; when both bodies are
// empty there is nothing to fence and the #ifdef itself is omitted.
export const gateGzip = (d: TemplateData, gzipBody: string, plainBody: string, indent = '  '): string => {
  return !gzipBody && !plainBody
    ? ''
    : sw(d.gzip, {
        always: gzipBody,
        never: plainBody,
        compiler: [
          `${indent}#ifdef ${d.definePrefix}_ENABLE_GZIP`,
          gzipBody,
          ...(plainBody ? [`${indent}#else`, plainBody] : []),
          `${indent}#endif`
        ].join('\n')
      });
};

// Cache-Control is independent of the ETag switch: --cachetime must survive --etag=never, and an
// ifdef'd-out ETag must not take caching down with it. Only the validator line is gated.
// Emitting this from one place is the point - four engine copies drifting apart is how the 304
// lost its headers.
export const genCacheHeaders = (
  d: TemplateData,
  source: TransformedSource,
  emit: (header: string, value: string) => string
): string =>
  [emit('Cache-Control', `"${cacheCtrl(source)}"`), gateEtag(d, emit('ETag', `etag_${source.dataname}`))]
    .filter(Boolean)
    .join('\n');

const ETAG_HEX_LENGTH = 16;

// RFC 9110: opaque-tag = DQUOTE *etagc DQUOTE — the quotes are part of the value.
// The full hash stays in the JSON manifest; only the emitted tag is truncated.
export const etagLiteral = (sha256: string): string => String.raw`"\"${sha256.slice(0, ETAG_HEX_LENGTH)}\""`;

export const computeRouteCount = (
  sources: CppCodeSources,
  engine: ICopyFilesArguments['engine'],
  basePath: string,
  isSpa: boolean
): number => {
  const hasDefault = findDefaultSource(sources) !== undefined;
  if (engine === 'psychic') {
    // psychic aliases the default route onto the existing handler when basePath is empty, so no extra handler is registered.
    // File routes are HTTP_ANY (one endpoint serves GET and HEAD), but the SPA catch-all is registered once per method.
    const defaultExtra = hasDefault && basePath ? defaultUris(engine, basePath).length : 0;
    const spaExtra = isSpa && hasDefault && basePath ? 2 : 0;
    return sources.length + defaultExtra + spaExtra;
  }
  // espidf/async/webserver always register separate default-route handlers and a separate SPA/404 handler
  const defaultExtra = hasDefault ? defaultUris(engine, basePath).length : 0;
  const spaExtra = isSpa && hasDefault ? 1 : 0;
  return sources.length + defaultExtra + spaExtra;
};

// Who gets the _URI_HANDLERS defines: espidf's httpd_config_t.max_uri_handlers actually consumes
// them ('loadBearing'), psychic overwrites server.config.max_uri_handlers in start() so they are
// documentation only ('informational'), and async/webserver have no handler table to size.
export type UriHandlerMode = 'none' | 'informational' | 'loadBearing';

export const genCommonHeader = (d: TemplateData, uriHandlerMode: UriHandlerMode): string => {
  const lines: string[] = ['#pragma once'];
  const etagWarn = sw(d.etag, {
    always: [
      `#ifdef ${d.definePrefix}_ENABLE_ETAG`,
      `#warning ${d.definePrefix}_ENABLE_ETAG has no effect because it is permanently switched ON`,
      '#endif'
    ].join('\n'),
    never: [
      `#ifdef ${d.definePrefix}_ENABLE_ETAG`,
      `#warning ${d.definePrefix}_ENABLE_ETAG has no effect because it is permanently switched OFF`,
      '#endif'
    ].join('\n')
  });
  if (etagWarn) lines.push(etagWarn);
  const gzipWarn = sw(d.gzip, {
    always: [
      `#ifdef ${d.definePrefix}_ENABLE_GZIP`,
      `#warning ${d.definePrefix}_ENABLE_GZIP has no effect because it is permanently switched ON`,
      '#endif'
    ].join('\n'),
    never: [
      `#ifdef ${d.definePrefix}_ENABLE_GZIP`,
      `#warning ${d.definePrefix}_ENABLE_GZIP has no effect because it is permanently switched OFF`,
      '#endif'
    ].join('\n')
  });
  if (gzipWarn) lines.push(gzipWarn);
  lines.push('//');
  if (d.version) lines.push(`#define ${d.definePrefix}_VERSION "${d.version}"`);
  lines.push(
    `#define ${d.definePrefix}_COUNT ${d.fileCount}`,
    `#define ${d.definePrefix}_SIZE ${d.fileSize}`,
    `#define ${d.definePrefix}_SIZE_GZIP ${d.fileGzipSize}`
  );
  if (uriHandlerMode !== 'none') {
    if (uriHandlerMode === 'informational')
      lines.push(
        `// Informational: PsychicHttp 3.x sizes the esp-idf handler table itself in start(), so`,
        `// assigning these to server.config.max_uri_handlers has no effect.`
      );
    lines.push(
      `#define ${d.definePrefix}_URI_HANDLERS ${d.uriHandlers}`,
      `#define ${d.definePrefix}_MAX_URI_HANDLERS ${d.maxUriHandlers}`
    );
  }
  lines.push('//');
  for (const s of d.sources) lines.push(`#define ${d.definePrefix}_FILE_${s.datanameUpperCase}`);
  lines.push('//');
  for (const g of d.filesByExtension) lines.push(`#define ${d.definePrefix}_${g.extension}_FILES ${g.count}`);
  return lines.join('\n');
};

// Not routed through sw(): its cases object would force both arms to be built, and only the
// 'compiler' mode actually emits both. Branching explicitly keeps the discarded arm uncomputed.
export const genDataArrays = (d: TemplateData, options: { elementType: string; isProgmem: boolean }): string => {
  const mem = options.isProgmem ? ' PROGMEM' : '';
  const arrays = (isGzipped: boolean): string =>
    d.sources
      .map((s) =>
        isGzipped
          ? `static const ${options.elementType} datagzip_${s.dataname}[${s.lengthGzip}]${mem} = { ${bufferToByteString(s.contentGzip)} };`
          : `static const ${options.elementType} data_${s.dataname}[${s.length}]${mem} = { ${bufferToByteString(s.content)} };`
      )
      .join('\n');
  if (d.gzip === 'always') return arrays(true);
  if (d.gzip === 'never') return arrays(false);
  return d.gzip === 'compiler'
    ? [`#ifdef ${d.definePrefix}_ENABLE_GZIP`, arrays(true), '#else', arrays(false), '#endif'].join('\n')
    : '';
};

export const genEtagArrays = (d: TemplateData): string =>
  gateEtag(
    d,
    d.sources.map((s) => `static const char etag_${s.dataname}[] = ${etagLiteral(s.sha256)};`).join('\n'),
    ''
  );

// In compiler mode the manifest may only name what the build actually declares and embeds. A
// function-like macro drops its argument unexpanded, so the #ifdef'd-out etag_ arrays are never seen.
const genManifestMacro = (prefix: string, flag: string, name: string, fallback: string): string =>
  [
    `#ifdef ${prefix}_ENABLE_${flag}`,
    `#define ${prefix}_${name}(x) x`,
    '#else',
    `#define ${prefix}_${name}(x) ${fallback}`,
    '#endif'
  ].join('\n');

const manifestEtag = (d: TemplateData, s: TransformedSource): string => {
  if (d.etag === 'never') return 'NULL';
  return d.etag === 'compiler' ? `${d.definePrefix}_ETAG_REF(etag_${s.dataname})` : `etag_${s.dataname}`;
};

const manifestGzipSize = (d: TemplateData, s: TransformedSource): string => {
  if (!s.isGzip || d.gzip === 'never') return '0';
  return d.gzip === 'compiler' ? `${d.definePrefix}_GZIP_SIZE(${s.lengthGzip})` : s.lengthGzip.toString();
};

// espidf's header is compiled as C, where a bare `struct X {}` does not introduce the bare name X.
export const genManifest = (d: TemplateData, isCStyle = false): string =>
  [
    isCStyle ? `// File manifest struct (C-compatible typedef)` : `// File manifest struct`,
    isCStyle ? `typedef struct {` : `struct ${d.definePrefix}_FileInfo {`,
    `  const char* path;`,
    `  uint32_t size;`,
    `  uint32_t gzipSize;`,
    `  const char* etag;`,
    `  const char* contentType;`,
    isCStyle ? `} ${d.definePrefix}_FileInfo;` : `};`,
    ...(d.etag === 'compiler' ? [genManifestMacro(d.definePrefix, 'ETAG', 'ETAG_REF', 'NULL')] : []),
    ...(d.gzip === 'compiler' ? [genManifestMacro(d.definePrefix, 'GZIP', 'GZIP_SIZE', '0')] : []),
    `// File manifest array`,
    `static const ${d.definePrefix}_FileInfo ${d.definePrefix}_FILES[] = {`,
    ...d.sources.map(
      (s) =>
        `  { "${cString(`${d.basePath}/${s.filename}`)}", ${s.length}, ${manifestGzipSize(d, s)}, ${manifestEtag(d, s)}, "${s.mime}" },`
    ),
    `};`,
    `static const size_t ${d.definePrefix}_FILE_COUNT = sizeof(${d.definePrefix}_FILES) / sizeof(${d.definePrefix}_FILES[0]);`
  ].join('\n');

// The C++ engines need extern "C" so the weak symbol keeps a C name users can override from either
// language; espidf's header is already C, where the attribute leads and extern "C" is not a thing.
export const genHook = (d: TemplateData, isExternC = true): string => {
  const signature = isExternC ? 'extern "C" void __attribute__((weak))' : '__attribute__((weak)) void';
  return `// File served hook - override with your own implementation\n${signature} ${d.definePrefix}_onFileServed(const char* path, int statusCode) {}`;
};

const getGenerator = (engine: ICopyFilesArguments['engine']): ((d: TemplateData) => string) => {
  switch (engine) {
    case 'psychic':
      return genPsychicCpp;
    case 'async':
      return genAsyncCpp;
    case 'espidf':
      return genEspIdfCpp;
    case 'webserver':
      return genWebserverCpp;
  }
};

const postProcessCppCode = (code: string): string =>
  code
    .split('\n')
    .map((line) => line.trimEnd())
    .filter(Boolean)
    .map((line) => (line === '//' ? '' : line))
    .join('\n')
    .replaceAll(/\n{2,}/g, '\n');

// `totals` lets the caller hand over the sums it already accumulated while compressing. They are
// identical to the reductions below, because createSourceEntry aliases contentGzip to content when
// gzip is unused - the fallback exists only for callers that have no summary to pass.
export const getCppCode = (
  sources: CppCodeSources,
  filesByExtension: ExtensionGroups,
  options: ICopyFilesArguments,
  totals?: { size: number; gzipsize: number }
): string => {
  const defaultSource = findDefaultSource(sources);
  const transformedSources = sources.map((s) => {
    const effectiveCacheTime =
      s.mime === 'text/html'
        ? (options.cachetimeHtml ?? options.cachetime)
        : (options.cachetimeAssets ?? options.cachetime);
    return transformSourceToTemplateData(s, s === defaultSource, effectiveCacheTime);
  });
  const spaSource = options.spa ? transformedSources.find((s) => s.isDefault) : undefined;
  const routeCount = computeRouteCount(sources, options.engine, options.basePath, !!options.spa);
  const templateData: TemplateData = {
    config: formatConfig(options),
    now: (() => {
      const d = new Date();
      return `${d.toLocaleDateString()} ${d.toLocaleTimeString()}`;
    })(),
    fileCount: sources.length.toString(),
    fileSize: (totals?.size ?? sources.reduce((previous, current) => previous + current.content.length, 0)).toString(),
    fileGzipSize: (
      totals?.gzipsize ?? sources.reduce((previous, current) => previous + current.contentGzip.length, 0)
    ).toString(),
    sources: transformedSources,
    filesByExtension,
    etag: options.etag,
    gzip: options.gzip,
    created: options.created,
    version: options.version,
    methodName: options.espmethod,
    definePrefix: options.define,
    basePath: options.basePath,
    spa: !!options.spa,
    spaSource,
    uriHandlers: routeCount.toString(),
    maxUriHandlers: (routeCount + 5).toString()
  };
  return postProcessCppCode(getGenerator(options.engine)(templateData));
};
