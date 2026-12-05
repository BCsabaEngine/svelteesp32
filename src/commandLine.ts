import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

import { cyanLog, yellowLog } from './consoleColor';
import { getInvalidEngineError } from './errorMessages';

export interface ICopyFilesArguments {
  engine: 'psychic' | 'async' | 'espidf' | 'webserver';
  sourcepath: string;
  outputfile: string;
  espmethod: string;
  define: string;
  gzip: 'always' | 'never' | 'compiler';
  etag: 'always' | 'never' | 'compiler';
  cachetime: number;
  cachetimeHtml?: number;
  cachetimeAssets?: number;
  created: boolean;
  version: string;
  exclude: string[];
  basePath: string;
  maxSize?: number;
  maxGzipSize?: number;
  noIndexCheck?: boolean;
  dryRun?: boolean;
  analyze?: boolean;
  spa?: boolean;
  manifest?: boolean;
  help?: boolean;
  configSource: 'cli' | 'rcfile' | 'vite';
}

export interface IRcFileConfig {
  engine?: 'psychic' | 'async' | 'espidf' | 'webserver';
  sourcepath?: string;
  outputfile?: string;
  espmethod?: string;
  define?: string;
  gzip?: 'always' | 'never' | 'compiler';
  etag?: 'always' | 'never' | 'compiler';
  cachetime?: number;
  cachetimehtml?: number;
  cachetimeassets?: number;
  created?: boolean | 'true' | 'false';
  version?: string;
  exclude?: string[];
  basepath?: string;
  maxsize?: number | string;
  maxgzipsize?: number | string;
  noindexcheck?: boolean | 'true' | 'false';
  dryrun?: boolean | 'true' | 'false';
  analyze?: boolean | 'true' | 'false';
  spa?: boolean | 'true' | 'false';
  manifest?: boolean | 'true' | 'false';
}

function showHelp(exitCode = 0): void {
  console.log(`
svelteesp32 - Svelte JS to ESP32 converter

Commands:
  init                       Create .svelteesp32rc.json interactively
  doctor | check [--strict]  Lint the source directory for problems found only after flashing
                             (base path mismatch, CDN references, leftovers, URI length, name collisions)

Configuration:
  --config <path>            Use custom RC file (default: search for .svelteesp32rc[.json])

Options:
  -e, --engine <value>       The engine for which the include file is created
                             (psychic|async|espidf|webserver) (default: "psychic")
  -s, --sourcepath <path>    Source dist folder with compiled web files (required)
  -o, --outputfile <path>    Generated output file with path (default: "svelteesp32.h")
  --etag <value>             Use ETAG header for cache (always|never|compiler) (default: "never")
  --gzip <value>             Compress content with gzip (always|never|compiler) (default: "always")
  --created                  Include creation time in the output file (default: false)
  --version <value>          Include version info in the output file (default: "")
  --espmethod <name>         Name of generated method (default: "initSvelteStaticFiles")
  --define <prefix>          Prefix of c++ defines (default: "SVELTEESP32")
  --cachetime <seconds>      max-age cache time in seconds (default: 0)
  --cachetimehtml <sec>      Cache-Control max-age for HTML files (overrides --cachetime)
  --cachetimeassets <sec>    Cache-Control max-age for non-HTML assets (overrides --cachetime)
  --exclude <pattern>        Exclude files matching glob pattern (repeatable or comma-separated)
                             Patterns without a "/" match at any depth ("*.map" = "**/*.map");
                             patterns with a "/" are relative to the source directory
                             Examples: --exclude="*.map" --exclude="test/**/*.ts"
  --basepath <path>          URL prefix for all routes (e.g., "/ui") (default: "")
  --maxsize <size>           Maximum total uncompressed size (e.g., 400k, 1.5m, 409600)
  --maxgzipsize <size>       Maximum total gzip size (e.g., 150k, 1m, 153600)
  --noindexcheck             Do not fail when index.html/index.htm is missing from the source root (default: false)
  --dryrun                   Show summary without writing the output file (default: false)
  --analyze                  Print per-file size table and budget status without writing (default: false)
  --spa                      Serve index.html for unmatched routes (SPA routing) (default: false)
  --manifest                 Write companion JSON manifest file alongside the header (default: false)
  -h, --help                 Show this help
  -v, --version              Print the svelteesp32 version (--version <value> embeds one instead)

RC File:
  The tool searches for .svelteesp32rc.json (or .svelteesp32rc) in:
    1. Current directory (./.svelteesp32rc.json)
    2. User home directory (~/.svelteesp32rc.json)

  Example RC file (all fields optional):
    {
      "engine": "psychic",
      "sourcepath": "./dist",
      "outputfile": "./output.h",
      "etag": "always",
      "gzip": "always",
      "exclude": ["*.map", "*.md"],
      "basepath": "/ui",
      "maxsize": "400k",
      "maxgzipsize": "150k",
      "noindexcheck": false,
      "spa": false
    }

  CLI arguments override RC file values.
`);
  process.exit(exitCode);
}

// Throws rather than exiting: validateRcConfig also runs inside the Vite plugin, where a
// process.exit would take the whole build down instead of surfacing a plugin error. parseArguments
// turns this back into the CLI's console.error + exit(1) at the boundary.
class InvalidEngineError extends Error {
  readonly value: string;

  constructor(value: string) {
    super(`Invalid engine: ${value}`);
    this.name = 'InvalidEngineError';
    this.value = value;
  }
}

function validateEngine(value: string): 'psychic' | 'async' | 'espidf' | 'webserver' {
  if (['psychic', 'async', 'espidf', 'webserver'].includes(value))
    return value as 'psychic' | 'async' | 'espidf' | 'webserver';

  throw new InvalidEngineError(value);
}

function validateTriState(value: string, name: string): 'always' | 'never' | 'compiler' {
  if (['always', 'never', 'compiler'].includes(value)) return value as 'always' | 'never' | 'compiler';

  throw new Error(`Invalid ${name}: ${value}`);
}

function validateCppIdentifier(value: string, name: string): string {
  if (!/^[A-Z_a-z]\w*$/.test(value))
    throw new Error(
      `${name} must be a valid C++ identifier (letters, digits, underscores, not starting with a digit): ${value}`
    );
  return value;
}

export function validateBasePath(value: string): string {
  if (value === '') return value;
  if (!value.startsWith('/')) throw new Error(`basePath must start with /: ${value}`);
  if (value.endsWith('/')) throw new Error(`basePath must not end with /: ${value}`);
  if (value.includes('//')) throw new Error(`basePath must not contain //: ${value}`);
  if (value.includes('"')) throw new Error(`basePath must not contain double quotes: ${value}`);
  if (value.includes('\\')) throw new Error(`basePath must not contain backslashes: ${value}`);
  return value;
}

function validateVersion(value: string): string {
  if (!/^[\w+.-]+$/.test(value))
    throw new Error(`version must only contain word characters, dots, hyphens, and plus signs: ${value}`);
  return value;
}

// CLI cache times are truncated to whole seconds; NaN and Infinity would end up as max-age=NaN/Infinity
function parseCacheTime(value: string, name: string): number {
  const seconds = Math.trunc(Number(value));
  if (!Number.isFinite(seconds)) throw new TypeError(`Invalid ${name}: ${value}`);
  if (seconds < 0) throw new TypeError(`Invalid ${name}: ${value} (must be non-negative)`);
  return seconds;
}

// Split a comma-separated pattern list, keeping commas inside {...} braces: "{ts,tsx}.x,*.map" → 2 patterns
export function splitPatterns(value: string): string[] {
  const patterns: string[] = [];
  let current = '';
  let depth = 0;
  for (const character of value) {
    if (character === '{') depth++;
    else if (character === '}' && depth > 0) depth--;

    if (character === ',' && depth === 0) {
      patterns.push(current);
      current = '';
    } else current += character;
  }
  patterns.push(current);
  return patterns.map((p) => p.trim()).filter(Boolean);
}

function parseSize(value: string, name: string): number {
  const trimmed = value.trim();
  const match = trimmed.match(/^(\d+(?:\.\d+)?)\s*([KMkm])?$/);

  if (!match || !match[1])
    throw new Error(`${name} must be a positive number with optional k/K (×1024) or m/M (×1024²) suffix: ${value}`);

  const numericPart = Number(match[1]);
  const suffix = match[2]?.toLowerCase();

  let bytes: number;
  if (suffix === 'k') bytes = numericPart * 1024;
  else if (suffix === 'm') bytes = numericPart * 1024 * 1024;
  else bytes = numericPart;

  bytes = Math.round(bytes);

  if (bytes <= 0 || !Number.isFinite(bytes)) throw new Error(`${name} must be a positive integer: ${value}`);

  return bytes;
}

function findRcFile(customConfigPath?: string): string | undefined {
  // If --config specified, use that exclusively
  if (customConfigPath) {
    if (existsSync(customConfigPath)) return customConfigPath;
    throw new Error(`Config file not found: ${customConfigPath}`);
  }

  // Check current directory
  for (const filename of ['.svelteesp32rc.json', '.svelteesp32rc']) {
    const cwdPath = path.join(process.cwd(), filename);
    if (existsSync(cwdPath)) return cwdPath;
  }

  // Check home directory
  const homeDirectory = homedir();
  for (const filename of ['.svelteesp32rc.json', '.svelteesp32rc']) {
    const homePath = path.join(homeDirectory, filename);
    if (existsSync(homePath)) return homePath;
  }

  return undefined;
}

function findPackageJson(rcFilePath: string): string | undefined {
  const rcDirectory = path.dirname(rcFilePath);
  const packageJsonPath = path.join(rcDirectory, 'package.json');
  return existsSync(packageJsonPath) ? packageJsonPath : undefined;
}

function parsePackageJson(packageJsonPath: string): Record<string, unknown> {
  try {
    const content = readFileSync(packageJsonPath, 'utf8');
    return JSON.parse(content);
  } catch (error) {
    throw new Error(`Failed to parse package.json at ${packageJsonPath}: ${(error as Error).message}`, {
      cause: error
    });
  }
}

function getNpmPackageVariable(packageJson: Record<string, unknown>, variableName: string): string | undefined {
  const prefix = '$npm_package_';
  if (!variableName.startsWith(prefix)) return undefined;

  const pathString = variableName.slice(prefix.length);
  const pathSegments = pathString.split('_');

  let current: unknown = packageJson;
  for (const segment of pathSegments) {
    if (current === null || current === undefined) return undefined;
    if (typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[segment];
  }

  return current === null || current === undefined ? undefined : String(current);
}

// Runs before validateRcConfig, so the values are still whatever JSON.parse produced
function hasNpmVariable(value: unknown): boolean {
  return typeof value === 'string' && value.includes('$npm_package_');
}

// The single list of string fields that may carry $npm_package_ variables: detection, the
// "variables found in fields" error and the interpolation itself all read from it, so adding an
// interpolatable option is a one-line change. Order is load-bearing for the error message.
const INTERPOLATABLE_KEYS = ['sourcepath', 'outputfile', 'version', 'espmethod', 'define', 'basepath'] as const;

function hasNpmVariables(config: IRcFileConfig): boolean {
  return (
    INTERPOLATABLE_KEYS.some((key) => hasNpmVariable(config[key])) ||
    (Array.isArray(config.exclude) && config.exclude.some((pattern) => hasNpmVariable(pattern)))
  );
}

function interpolateNpmVariables(config: IRcFileConfig, rcFilePath: string): IRcFileConfig {
  // Quick check - return unchanged if no variables
  if (!hasNpmVariables(config)) return config;

  // Find package.json
  const packageJsonPath = findPackageJson(rcFilePath);
  if (!packageJsonPath) {
    const affectedFields: string[] = INTERPOLATABLE_KEYS.filter((key) => hasNpmVariable(config[key]));
    if (config.exclude)
      for (const [index, pattern] of config.exclude.entries())
        if (pattern.includes('$npm_package_')) affectedFields.push(`exclude[${index}]`);

    throw new Error(
      `RC file uses npm package variables but package.json not found in ${path.dirname(rcFilePath)}\n` +
        `Variables found in fields: ${affectedFields.join(', ')}\n` +
        `Please ensure package.json exists in the same directory as your RC file.`
    );
  }

  // Parse package.json
  const packageJson = parsePackageJson(packageJsonPath);

  // Interpolation function
  const interpolateString = (value: string): string => {
    // Match $npm_package_ followed by field name (stops at _ + uppercase)
    // This allows: version, repository_type, but stops at _STATIC
    const regex = /\$npm_package_[\dA-Za-z]+(?:_[a-z][\dA-Za-z]*)*/g;
    return value.replaceAll(regex, (match: string) => getNpmPackageVariable(packageJson, match) ?? match);
  };

  // Create new config with interpolated values
  const result: IRcFileConfig = { ...config };

  for (const key of INTERPOLATABLE_KEYS) {
    const value = result[key];
    if (value) result[key] = interpolateString(value);
  }
  if (result.exclude)
    result.exclude = result.exclude.map((pattern) =>
      typeof pattern === 'string' ? interpolateString(pattern) : pattern
    );

  return result;
}

function loadRcFile(rcPath: string): IRcFileConfig {
  try {
    const content = readFileSync(rcPath, 'utf8');
    const config = JSON.parse(content);

    // Interpolate npm package variables before validation
    const interpolatedConfig = interpolateNpmVariables(config, rcPath);

    return validateRcConfig(interpolatedConfig, rcPath);
  } catch (error) {
    if (error instanceof SyntaxError)
      throw new Error(`Invalid JSON in RC file ${rcPath}: ${error.message}`, { cause: error });

    throw error;
  }
}

export function loadRcFileConfig(configPath?: string): Partial<IRcFileConfig> {
  const rcPath = findRcFile(configPath);
  return rcPath ? loadRcFile(rcPath) : {};
}

function validateSizeOption(configObject: Record<string, unknown>, key: string): void {
  const value = configObject[key];
  if (value === undefined) return;
  if (typeof value === 'string')
    try {
      configObject[key] = parseSize(value, key);
    } catch {
      throw new TypeError(`Invalid ${key} in RC file: ${value} (must be a positive number with optional k/m suffix)`);
    }
  else if (typeof value !== 'number' || Number.isNaN(value) || value <= 0)
    throw new TypeError(`Invalid ${key} in RC file: ${value} (must be a positive number)`);
}

// RC files accept booleans either as JSON booleans or as the strings "true"/"false".
const RC_BOOLEAN_KEYS = ['created', 'noindexcheck', 'dryrun', 'analyze', 'spa', 'manifest'] as const;
const RC_CACHETIME_KEYS = ['cachetime', 'cachetimehtml', 'cachetimeassets'] as const;

function validateBooleanOption(configObject: Record<string, unknown>, key: string): void {
  const value = configObject[key];
  if (value === undefined) return;
  if (typeof value !== 'boolean' && value !== 'true' && value !== 'false')
    throw new TypeError(`Invalid ${key} in RC file: ${value} (must be boolean)`);
}

function validateCacheTimeOption(configObject: Record<string, unknown>, key: string): void {
  const value = configObject[key];
  if (value === undefined) return;
  if (typeof value !== 'number' || !Number.isSafeInteger(value))
    throw new TypeError(`Invalid ${key} in RC file: ${value} (must be a whole number of seconds)`);
  if (value < 0) throw new TypeError(`Invalid ${key} in RC file: ${value} (must be non-negative)`);
}

// Keep in sync with svelteesp32.schema.json (test/unit/rcSchema.test.ts enforces it). `$schema` is editor metadata.
export const RC_VALID_KEYS: ReadonlySet<string> = new Set([
  '$schema',
  'engine',
  'sourcepath',
  'outputfile',
  'espmethod',
  'define',
  'gzip',
  'etag',
  'cachetime',
  'cachetimehtml',
  'cachetimeassets',
  'created',
  'version',
  'exclude',
  'basepath',
  'maxsize',
  'maxgzipsize',
  'noindexcheck',
  'dryrun',
  'analyze',
  'spa',
  'manifest'
]);

const RC_STRING_KEYS = ['sourcepath', 'outputfile', 'version', 'espmethod', 'define', 'basepath'] as const;

export function validateRcConfig(config: unknown, rcPath: string): IRcFileConfig {
  if (typeof config !== 'object' || config === null) throw new Error(`RC file ${rcPath} must contain a JSON object`);

  // Type assertion after runtime check
  const configObject = config as Record<string, unknown>;

  // Warn about unknown keys
  for (const key of Object.keys(configObject))
    if (!RC_VALID_KEYS.has(key)) console.warn(yellowLog(`Warning: Unknown property '${key}' in RC file ${rcPath}`));

  // Validate individual properties
  for (const key of RC_STRING_KEYS) {
    const value = configObject[key];
    if (value !== undefined && typeof value !== 'string')
      throw new TypeError(`Invalid ${key} in RC file: ${value} (must be a string)`);
  }

  if (configObject['engine'] !== undefined) configObject['engine'] = validateEngine(configObject['engine'] as string);

  if (configObject['etag'] !== undefined)
    configObject['etag'] = validateTriState(configObject['etag'] as string, 'etag');

  if (configObject['gzip'] !== undefined)
    configObject['gzip'] = validateTriState(configObject['gzip'] as string, 'gzip');

  if (configObject['version'] !== undefined) validateVersion(configObject['version'] as string);

  if (configObject['espmethod'] !== undefined) validateCppIdentifier(configObject['espmethod'] as string, 'espmethod');

  if (configObject['define'] !== undefined) validateCppIdentifier(configObject['define'] as string, 'define');

  for (const key of RC_CACHETIME_KEYS) validateCacheTimeOption(configObject, key);

  if (configObject['exclude'] !== undefined) {
    if (!Array.isArray(configObject['exclude'])) throw new TypeError("'exclude' in RC file must be an array");

    // Validate each exclude pattern is a string
    const excludePatterns = configObject['exclude'];
    for (const pattern of excludePatterns)
      if (typeof pattern !== 'string') throw new TypeError('All exclude patterns must be strings');
  }

  validateSizeOption(configObject, 'maxsize');
  validateSizeOption(configObject, 'maxgzipsize');

  for (const key of RC_BOOLEAN_KEYS) validateBooleanOption(configObject, key);

  if (configObject['outputfile'] !== undefined && path.isAbsolute(configObject['outputfile'] as string))
    throw new Error(
      `'outputfile' in RC file must be a relative path (use --outputfile CLI flag for absolute paths): ${configObject['outputfile']}`
    );

  return configObject;
}

export function parseArguments(): ICopyFilesArguments {
  try {
    return parseCommandLine();
  } catch (error) {
    if (!(error instanceof InvalidEngineError)) throw error;
    console.error(getInvalidEngineError(error.value));
    process.exit(1);
  }
}

// Typed void rather than never, like showHelp(): tests stub process.exit
function showVersion(): void {
  console.log(String(parsePackageJson(path.join(__dirname, '..', 'package.json'))['version']));
  process.exit(0);
}

// `--version <value>` embeds a version string in the header; without a value it asks for ours
const isVersionRequest = (argument: string, nextArgument: string | undefined): boolean =>
  argument === '-v' || (argument === '--version' && (nextArgument === undefined || nextArgument.startsWith('-')));

function parseCommandLine(): ICopyFilesArguments {
  const arguments_ = process.argv.slice(2);

  // Help and version are answered before any RC file is read, so a broken one cannot block them
  if (arguments_.some((argument) => argument === '--help' || argument === '-h')) {
    showHelp();
    return {} as ICopyFilesArguments; // process.exit(0) in showHelp() means this is unreachable in production
  }
  if (arguments_.some((argument, index) => isVersionRequest(argument, arguments_[index + 1]))) {
    showVersion();
    return {} as ICopyFilesArguments; // process.exit(0) in showVersion() means this is unreachable in production
  }

  // STEP 1: Check for --config flag first
  let customConfigPath: string | undefined;
  for (let index = 0; index < arguments_.length; index++) {
    const argument = arguments_[index];
    if (!argument) continue;

    if (argument === '--config' && arguments_[index + 1] !== undefined) {
      customConfigPath = arguments_[index + 1];
      break;
    }
    if (argument.startsWith('--config=')) {
      customConfigPath = argument.slice('--config='.length);
      break;
    }
  }

  // STEP 2: Find and load RC file
  const rcPath = findRcFile(customConfigPath);

  if (rcPath) {
    console.log(cyanLog(`[SvelteESP32] Using config from: ${rcPath}`));
    if (!customConfigPath && path.dirname(rcPath) === process.cwd())
      console.warn(
        yellowLog(`Warning: Loading config from current directory — verify this file is trusted before proceeding.`)
      );
  }

  const rcConfig = rcPath ? loadRcFile(rcPath) : {};

  // STEP 3: Initialize with defaults
  const result: Partial<ICopyFilesArguments> = {
    engine: 'psychic',
    outputfile: 'svelteesp32.h',
    etag: 'never',
    gzip: 'always',
    created: false,
    version: '',
    espmethod: 'initSvelteStaticFiles',
    define: 'SVELTEESP32',
    cachetime: 0,
    exclude: [],
    basePath: '',
    configSource: 'cli'
  };

  // STEP 4: Merge RC file values (conditional per-key merges)
  if (rcConfig.engine) result.engine = rcConfig.engine;
  if (rcConfig.sourcepath) result.sourcepath = rcConfig.sourcepath;
  if (rcConfig.outputfile) result.outputfile = rcConfig.outputfile;
  if (rcConfig.etag) result.etag = rcConfig.etag;
  if (rcConfig.gzip) result.gzip = rcConfig.gzip;
  if (rcConfig.cachetime !== undefined) result.cachetime = rcConfig.cachetime;
  if (rcConfig.cachetimehtml !== undefined) result.cachetimeHtml = rcConfig.cachetimehtml;
  if (rcConfig.cachetimeassets !== undefined) result.cachetimeAssets = rcConfig.cachetimeassets;
  if (rcConfig.created !== undefined) result.created = rcConfig.created === true || rcConfig.created === 'true';
  if (rcConfig.version) result.version = rcConfig.version;
  if (rcConfig.espmethod) result.espmethod = rcConfig.espmethod;
  if (rcConfig.define) result.define = rcConfig.define;
  if (rcConfig.basepath !== undefined) result.basePath = validateBasePath(rcConfig.basepath);
  if (rcConfig.maxsize !== undefined) result.maxSize = rcConfig.maxsize as number;
  if (rcConfig.maxgzipsize !== undefined) result.maxGzipSize = rcConfig.maxgzipsize as number;
  if (rcConfig.noindexcheck !== undefined)
    result.noIndexCheck = rcConfig.noindexcheck === true || rcConfig.noindexcheck === 'true';
  if (rcConfig.dryrun !== undefined) result.dryRun = rcConfig.dryrun === true || rcConfig.dryrun === 'true';
  if (rcConfig.analyze !== undefined) result.analyze = rcConfig.analyze === true || rcConfig.analyze === 'true';
  if (rcConfig.spa !== undefined) result.spa = rcConfig.spa === true || rcConfig.spa === 'true';
  if (rcConfig.manifest !== undefined) result.manifest = rcConfig.manifest === true || rcConfig.manifest === 'true';

  // Replace defaults with RC exclude if provided
  if (rcConfig.exclude && rcConfig.exclude.length > 0) result.exclude = [...rcConfig.exclude];

  // STEP 5: Parse CLI arguments
  const cliExclude: string[] = [];

  function applyFlag(flagName: string, value: string): void {
    switch (flagName) {
      case 'config':
        // Already processed, skip
        break;
      case 'engine':
        result.engine = validateEngine(value);
        break;
      case 'sourcepath':
        result.sourcepath = value;
        break;
      case 'outputfile':
        result.outputfile = value;
        break;
      case 'etag':
        result.etag = validateTriState(value, 'etag');
        break;
      case 'gzip':
        result.gzip = validateTriState(value, 'gzip');
        break;
      case 'version':
        result.version = validateVersion(value);
        break;
      case 'espmethod':
        result.espmethod = validateCppIdentifier(value, 'espmethod');
        break;
      case 'define':
        result.define = validateCppIdentifier(value, 'define');
        break;
      case 'cachetime':
        result.cachetime = parseCacheTime(value, 'cachetime');
        break;
      case 'cachetimehtml':
        result.cachetimeHtml = parseCacheTime(value, 'cachetimehtml');
        break;
      case 'cachetimeassets':
        result.cachetimeAssets = parseCacheTime(value, 'cachetimeassets');
        break;
      case 'exclude': {
        cliExclude.push(...splitPatterns(value));
        break;
      }
      case 'basepath':
        result.basePath = validateBasePath(value);
        break;
      case 'maxsize':
        result.maxSize = parseSize(value, '--maxsize');
        break;
      case 'maxgzipsize':
        result.maxGzipSize = parseSize(value, '--maxgzipsize');
        break;
      default:
        throw new Error(`Unknown flag: --${flagName}`);
    }
  }

  for (let index = 0; index < arguments_.length; index++) {
    const argument = arguments_[index];

    if (!argument) continue;

    // Handle --flag=value format
    if (argument.startsWith('--') && argument.includes('=')) {
      const parts = argument.split('=');
      const flag = parts[0];
      const value = parts.slice(1).join('=');

      if (!flag || !value) throw new Error(`Invalid argument format: ${argument}`);

      applyFlag(flag.slice(2), value);
      continue;
    }

    // Handle boolean flags without values
    if (argument === '--created') {
      result.created = true;
      continue;
    }

    if (argument === '--noindexcheck') {
      result.noIndexCheck = true;
      continue;
    }

    if (argument === '--dryrun') {
      result.dryRun = true;
      continue;
    }

    if (argument === '--analyze') {
      result.analyze = true;
      continue;
    }

    if (argument === '--spa') {
      result.spa = true;
      continue;
    }

    if (argument === '--manifest') {
      result.manifest = true;
      continue;
    }

    // Handle -flag value format
    if (argument.startsWith('-') && !argument.startsWith('--')) {
      const flag = argument.slice(1);
      const nextArgument = arguments_[index + 1];

      if (!nextArgument || nextArgument.startsWith('-')) throw new Error(`Missing value for flag: ${argument}`);

      switch (flag) {
        case 'e':
          result.engine = validateEngine(nextArgument);
          index++;
          break;
        case 's':
          result.sourcepath = nextArgument;
          index++;
          break;
        case 'o':
          result.outputfile = nextArgument;
          index++;
          break;
        default:
          throw new Error(`Unknown flag: ${argument}`);
      }
      continue;
    }

    // Handle --flag value format
    if (argument.startsWith('--')) {
      const flag = argument.slice(2);
      const nextArgument = arguments_[index + 1];

      if (!nextArgument || nextArgument.startsWith('-')) throw new Error(`Missing value for flag: ${argument}`);

      applyFlag(flag, nextArgument);
      index++;
      continue;
    }

    throw new Error(`Unknown argument: ${argument}`);
  }

  // STEP 6: Apply CLI exclude (replaces RC/defaults)
  if (cliExclude.length > 0) result.exclude = [...cliExclude];

  // STEP 7: Validate required arguments
  if (!result.sourcepath) {
    console.error('Error: --sourcepath is required (can be specified in RC file or CLI)');
    showHelp(1);
  }

  if (result.dryRun && result.analyze)
    throw new Error(
      '--analyze and --dryrun are mutually exclusive. Use --analyze for CI budget checks or --dryrun for a developer route preview.'
    );

  return result as ICopyFilesArguments;
}

// Export functions for testing
export { getNpmPackageVariable, hasNpmVariables, interpolateNpmVariables, parseSize, validateCppIdentifier };

export function formatConfig(commandLine: ICopyFilesArguments): string {
  const relativeOutput = path.relative(process.cwd(), commandLine.outputfile);
  // This line ends up in the header: an absolute path would publish the local directory layout
  const sourcepath = path.isAbsolute(commandLine.sourcepath)
    ? path.relative(process.cwd(), commandLine.sourcepath) || '.'
    : commandLine.sourcepath;
  const parts: string[] = [
    `source=${commandLine.configSource}`,
    `engine=${commandLine.engine}`,
    `sourcepath=${sourcepath}`,
    `outputfile=${relativeOutput}`,
    `etag=${commandLine.etag}`,
    `gzip=${commandLine.gzip}`,
    `cachetime=${commandLine.cachetime}`
  ];

  if (commandLine.cachetimeHtml !== undefined) parts.push(`cachetimeHtml=${commandLine.cachetimeHtml}`);

  if (commandLine.cachetimeAssets !== undefined) parts.push(`cachetimeAssets=${commandLine.cachetimeAssets}`);

  if (commandLine.created) parts.push(`created=${commandLine.created}`);

  if (commandLine.version) parts.push(`version=${commandLine.version}`);

  if (commandLine.espmethod) parts.push(`espmethod=${commandLine.espmethod}`);

  if (commandLine.define) parts.push(`define=${commandLine.define}`);

  if (commandLine.basePath) parts.push(`basePath=${commandLine.basePath}`);

  if (commandLine.maxSize !== undefined) parts.push(`maxSize=${commandLine.maxSize}`);

  if (commandLine.maxGzipSize !== undefined) parts.push(`maxGzipSize=${commandLine.maxGzipSize}`);

  if (commandLine.spa) parts.push(`spa=${commandLine.spa}`);

  if (commandLine.analyze) parts.push(`analyze=${commandLine.analyze}`);

  if (commandLine.exclude.length > 0) parts.push(`exclude=[${commandLine.exclude.join(', ')}]`);

  return parts.join(' ').replace(/[\n\r]/g, ' ');
}
