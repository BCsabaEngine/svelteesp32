import * as fs from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ICopyFilesArguments } from '../../src/commandLine';

// Empty strings/false are what formatConfig treats as "not set" for the optional parts
const formatConfigDefaults: ICopyFilesArguments = {
  engine: 'psychic',
  sourcepath: '/test/dist',
  outputfile: '/test/output.h',
  configSource: 'cli',
  etag: 'always',
  gzip: 'always',
  cachetime: 3600,
  exclude: [],
  created: false,
  version: '',
  espmethod: '',
  define: '',
  basePath: ''
};

vi.mock('node:fs', () => ({
  existsSync: vi.fn(() => true),
  readFileSync: vi.fn(() => '{}'),
  statSync: vi.fn(() => ({ isDirectory: () => true }))
}));

vi.mock('node:os', () => ({
  homedir: vi.fn(() => '/home/user')
}));

// Loads the given body as the RC file, then hands back a parser primed to read it
const parseWithRc = async (body: string) => {
  const fsModule = await import('node:fs');
  vi.mocked(fsModule.existsSync).mockReturnValue(true);
  vi.mocked(fsModule.readFileSync).mockReturnValue(body);
  const { parseArguments } = await import('../../src/commandLine');
  return parseArguments;
};

describe('commandLine', () => {
  const originalArgv = process.argv;
  const originalExit = process.exit;
  const originalConsoleLog = console.log;
  const originalConsoleError = console.error;
  const originalConsoleWarn = console.warn;

  beforeEach(() => {
    vi.clearAllMocks();
    process.exit = vi.fn() as never;
    console.log = vi.fn();
    console.error = vi.fn();
    console.warn = vi.fn();
  });

  afterEach(() => {
    process.argv = originalArgv;
    process.exit = originalExit;
    console.log = originalConsoleLog;
    console.error = originalConsoleError;
    console.warn = originalConsoleWarn;
    vi.resetModules();
  });

  describe('help display', () => {
    it('should show help text with --help flag', async () => {
      process.argv = ['node', 'script.js', '--help'];

      const { parseArguments } = await import('../../src/commandLine');
      parseArguments();

      expect(console.log).toHaveBeenCalled();
      // Find the help output among all console.log calls (first call might be RC file message)
      const allLogCalls = vi.mocked(console.log).mock.calls.map((call) => call[0]);
      const helpOutput = allLogCalls.find((call) => call?.includes('--engine'));
      expect(helpOutput).toBeDefined();
      expect(helpOutput).toContain('svelteesp32');
      expect(helpOutput).toContain('--engine');
      expect(helpOutput).toContain('--sourcepath');
      expect(helpOutput).toContain('--outputfile');
      expect(helpOutput).toContain('--etag');
      expect(helpOutput).toContain('--gzip');
      expect(helpOutput).toContain('--exclude');
      expect(helpOutput).toContain('--basepath');
      expect(process.exit).toHaveBeenCalledWith(0);
    });

    it('should show help text with -h flag', async () => {
      process.argv = ['node', 'script.js', '-h'];

      const { parseArguments } = await import('../../src/commandLine');
      parseArguments();

      expect(console.log).toHaveBeenCalled();
      const allLogCalls = vi.mocked(console.log).mock.calls.map((call) => call[0]);
      const helpOutput = allLogCalls.find((call) => call?.includes('svelteesp32 -'));
      expect(helpOutput).toBeDefined();
      expect(process.exit).toHaveBeenCalledWith(0);
    });

    it('should show help when --help is combined with other flags', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test', '--help'];

      const { parseArguments } = await import('../../src/commandLine');
      parseArguments();

      expect(console.log).toHaveBeenCalled();
      expect(process.exit).toHaveBeenCalledWith(0);
    });

    it('should include RC file documentation in help', async () => {
      process.argv = ['node', 'script.js', '--help'];

      const { parseArguments } = await import('../../src/commandLine');
      parseArguments();

      expect(console.log).toHaveBeenCalled();
      const allLogCalls = vi.mocked(console.log).mock.calls.map((call) => call[0]);
      const helpOutput = allLogCalls.find((call) => call?.includes('RC File'));
      expect(helpOutput).toBeDefined();
      expect(helpOutput).toContain('.svelteesp32rc.json');
    });

    it('should include all engine options in help', async () => {
      process.argv = ['node', 'script.js', '--help'];

      const { parseArguments } = await import('../../src/commandLine');
      parseArguments();

      expect(console.log).toHaveBeenCalled();
      const allLogCalls = vi.mocked(console.log).mock.calls.map((call) => call[0]);
      const helpOutput = allLogCalls.find((call) => call?.includes('--engine'));
      expect(helpOutput).toBeDefined();
      expect(helpOutput).toContain('psychic');
      expect(helpOutput).toContain('async');
      expect(helpOutput).toContain('espidf');
      expect(helpOutput).toContain('webserver');
    });
  });

  describe('edge cases', () => {
    it('should throw error for positional arguments without flag', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', 'unexpected_argument'];

      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow('Unknown argument: unexpected_argument');
    });

    it('should throw error for multiple positional arguments', async () => {
      process.argv = ['node', 'script.js', 'arg1'];

      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow('Unknown argument: arg1');
    });

    it('should handle unknown short flag', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '-x', 'value'];

      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow('Unknown flag: -x');
    });

    it('should handle unknown long flag with value', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--unknown-flag', 'value'];

      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow('Unknown flag: --unknown-flag');
    });
  });

  describe('argument parsing', () => {
    it('should parse arguments with --flag=value format', async () => {
      process.argv = [
        'node',
        'script.js',
        '--engine=async',
        '--sourcepath=/test/dist',
        '--outputfile=/test/output.h',
        '--etag=always',
        '--gzip=never'
      ];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.engine).toBe('async');
      expect(commandLine.sourcepath).toBe('/test/dist');
      expect(commandLine.outputfile).toBe('/test/output.h');
      expect(commandLine.etag).toBe('always');
      expect(commandLine.gzip).toBe('never');
    });

    it('should parse arguments with -flag value format', async () => {
      process.argv = ['node', 'script.js', '-e', 'async', '-s', '/test/dist', '-o', '/test/output.h'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.engine).toBe('async');
      expect(commandLine.sourcepath).toBe('/test/dist');
      expect(commandLine.outputfile).toBe('/test/output.h');
    });

    it('should parse arguments with --flag value format', async () => {
      process.argv = [
        'node',
        'script.js',
        '--engine',
        'espidf',
        '--sourcepath',
        '/test/dist',
        '--outputfile',
        '/test/output.h'
      ];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.engine).toBe('espidf');
      expect(commandLine.sourcepath).toBe('/test/dist');
      expect(commandLine.outputfile).toBe('/test/output.h');
    });

    it('should parse --etag with space format', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--etag', 'always'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.etag).toBe('always');
    });

    it('should parse --gzip with space format', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--gzip', 'compiler'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.gzip).toBe('compiler');
    });

    it('should parse --version with space format', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--version', 'v2.0.0'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.version).toBe('v2.0.0');
    });

    it('should parse --espmethod with space format', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--espmethod', 'myMethod'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.espmethod).toBe('myMethod');
    });

    it('should parse --define with space format', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--define', 'MYPREFIX'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.define).toBe('MYPREFIX');
    });

    it('should parse --cachetime with space format', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--cachetime', '3600'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.cachetime).toBe(3600);
    });

    it('should parse --config with space format', async () => {
      const mockRcContent = JSON.stringify({ engine: 'async', sourcepath: '/test/dist' });

      const fsModule = await import('node:fs');
      vi.mocked(fsModule.existsSync).mockImplementation((path) => {
        return path === '/custom/config.json' || path === '/test/dist';
      });
      vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);
      vi.mocked(fsModule.statSync).mockReturnValue({ isDirectory: () => true } as fs.Stats);

      process.argv = ['node', 'script.js', '--config', '/custom/config.json'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.engine).toBe('async');
    });

    it('should use default values when not specified', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.engine).toBe('psychic');
      expect(commandLine.outputfile).toBe('svelteesp32.h');
      expect(commandLine.etag).toBe('never');
      expect(commandLine.gzip).toBe('always');
      expect(commandLine.created).toBe(false);
      expect(commandLine.version).toBe('');
      expect(commandLine.espmethod).toBe('initSvelteStaticFiles');
      expect(commandLine.define).toBe('SVELTEESP32');
      expect(commandLine.cachetime).toBe(0);
    });

    it('should parse boolean flags', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--created'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.created).toBe(true);
    });

    it('should parse --noindexcheck flag', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--noindexcheck'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.noIndexCheck).toBe(true);
    });

    it('should parse --spa flag', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--spa'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.spa).toBe(true);
    });

    it('should have undefined spa by default', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.spa).toBeUndefined();
    });

    it('should have empty basePath by default', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.basePath).toBe('');
    });

    it('should parse --basepath=/ui with equals format', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--basepath=/ui'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.basePath).toBe('/ui');
    });

    it('should parse --basepath /admin with space format', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--basepath', '/admin'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.basePath).toBe('/admin');
    });

    it('should parse version, espmethod, define, and cachetime', async () => {
      process.argv = [
        'node',
        'script.js',
        '--sourcepath=/test/dist',
        '--version=v1.0.0',
        '--espmethod=myMethod',
        '--define=MYPREFIX',
        '--cachetime=86400'
      ];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.version).toBe('v1.0.0');
      expect(commandLine.espmethod).toBe('myMethod');
      expect(commandLine.define).toBe('MYPREFIX');
      expect(commandLine.cachetime).toBe(86_400);
    });

    it('should handle value with equals sign in --flag=value format', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--outputfile=./out=put.h'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.outputfile).toBe('./out=put.h');
    });
  });

  describe('splitPatterns', () => {
    it('should split on top-level commas and trim', async () => {
      const { splitPatterns } = await import('../../src/commandLine');
      expect(splitPatterns('*.map, *.md ,test/**/*.ts')).toEqual(['*.map', '*.md', 'test/**/*.ts']);
    });

    it('should keep commas inside braces', async () => {
      const { splitPatterns } = await import('../../src/commandLine');
      expect(splitPatterns('**/*.{ts,tsx,scss},*.map')).toEqual(['**/*.{ts,tsx,scss}', '*.map']);
      expect(splitPatterns('{a,{b,c}},d')).toEqual(['{a,{b,c}}', 'd']);
    });

    it('should drop empty entries', async () => {
      const { splitPatterns } = await import('../../src/commandLine');
      expect(splitPatterns(',a,,b,')).toEqual(['a', 'b']);
    });

    it('should tolerate an unbalanced closing brace', async () => {
      const { splitPatterns } = await import('../../src/commandLine');
      expect(splitPatterns('a},b')).toEqual(['a}', 'b']);
    });
  });

  describe('exclude patterns', () => {
    it('should parse single exclude pattern with --exclude=value format', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--exclude=*.map'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.exclude).toContain('*.map');
      expect(commandLine.exclude).not.toContain('.DS_Store');
    });

    it('should parse multiple exclude patterns with repeated flag', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--exclude=*.map', '--exclude=*.md'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.exclude).toContain('*.map');
      expect(commandLine.exclude).toContain('*.md');
    });

    it('should parse comma-separated exclude patterns', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--exclude=*.map,*.md,test/**/*.ts'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.exclude).toContain('*.map');
      expect(commandLine.exclude).toContain('*.md');
      expect(commandLine.exclude).toContain('test/**/*.ts');
    });

    it('should combine repeated flags and comma-separated patterns', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--exclude=*.map,*.md', '--exclude=test/**/*.ts'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.exclude).toContain('*.map');
      expect(commandLine.exclude).toContain('*.md');
      expect(commandLine.exclude).toContain('test/**/*.ts');
    });

    it('should have empty exclude patterns by default', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.exclude).toEqual([]);
    });

    it('should handle patterns with spaces after comma', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--exclude=*.map, *.md,  test/**/*.ts'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.exclude).toContain('*.map');
      expect(commandLine.exclude).toContain('*.md');
      expect(commandLine.exclude).toContain('test/**/*.ts');
    });

    it('should filter empty patterns after split', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--exclude=*.map,,*.md'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.exclude).toContain('*.map');
      expect(commandLine.exclude).toContain('*.md');
      // Empty string should not be in array
      expect(commandLine.exclude.filter((p) => p === '').length).toBe(0);
    });

    it('should parse exclude pattern with --flag value format', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--exclude', '*.map,*.md'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.exclude).toContain('*.map');
      expect(commandLine.exclude).toContain('*.md');
    });
  });

  describe('validation', () => {
    it('should show enhanced error for invalid engine', async () => {
      process.argv = ['node', 'script.js', '--engine=invalid', '--sourcepath=/test/dist'];

      const { parseArguments } = await import('../../src/commandLine');
      parseArguments();

      expect(console.error).toHaveBeenCalled();
      const errorMessage = vi.mocked(console.error).mock.calls[0]?.[0];
      expect(errorMessage).toContain('[ERROR]');
      expect(errorMessage).toContain('Invalid engine');
      expect(errorMessage).toContain("'invalid'");
      expect(errorMessage).toContain('psychic');
      expect(errorMessage).toContain('async');
      expect(process.exit).toHaveBeenCalledWith(1);
    });

    it('should accept all valid engine values', async () => {
      for (const engine of ['psychic', 'async', 'espidf']) {
        vi.resetModules();
        process.argv = ['node', 'script.js', `--engine=${engine}`, '--sourcepath=/test/dist'];

        const { parseArguments } = await import('../../src/commandLine');
        const commandLine = parseArguments();
        expect(commandLine.engine).toBe(engine);
      }
    });

    it('should validate etag tri-state values', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--etag=invalid'];

      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow('Invalid etag: invalid');
    });

    it('should accept all valid etag values', async () => {
      for (const etag of ['always', 'never', 'compiler']) {
        vi.resetModules();
        process.argv = ['node', 'script.js', '--sourcepath=/test/dist', `--etag=${etag}`];

        const { parseArguments } = await import('../../src/commandLine');
        const commandLine = parseArguments();
        expect(commandLine.etag).toBe(etag);
      }
    });

    it('should validate gzip tri-state values', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--gzip=invalid'];

      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow('Invalid gzip: invalid');
    });

    it('should validate cachetime is a number', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--cachetime=notanumber'];

      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow('Invalid cachetime: notanumber');
    });

    it.each(['Infinity', '-Infinity'])('should reject --cachetime=%s', async (value) => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', `--cachetime=${value}`];

      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow(`Invalid cachetime: ${value}`);
    });

    it('should truncate a fractional --cachetime to whole seconds', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--cachetime=1.9'];

      const { parseArguments } = await import('../../src/commandLine');
      expect(parseArguments().cachetime).toBe(1);
    });

    it.each(['cachetimehtml', 'cachetimeassets'])('should reject a negative --%s', async (flag) => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', `--${flag}=-5`];

      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow(`Invalid ${flag}: -5 (must be non-negative)`);
    });

    it('should throw error for unknown flag', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--unknown=value'];

      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow('Unknown flag: --unknown');
    });

    it('should throw error for missing value', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--engine'];

      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow('Missing value for flag: --engine');
    });

    it('should throw error for invalid argument format', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--='];

      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow('Invalid argument format: --=');
    });

    it('should reject basePath without leading slash', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--basepath=ui'];

      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow('basePath must start with /: ui');
    });

    it('should reject basePath with trailing slash', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--basepath=/ui/'];

      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow('basePath must not end with /: /ui/');
    });

    it('should reject basePath with double slash', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--basepath=/ui//admin'];

      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow('basePath must not contain //: /ui//admin');
    });

    it('should reject basePath containing double quotes', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--basepath=/ui"admin'];
      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow('basePath must not contain double quotes');
    });

    it('should reject basePath containing backslashes', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', String.raw`--basepath=/ui\admin`];
      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow('basePath must not contain backslashes');
    });

    it('should parse --maxsize with equals format', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--maxsize=400000'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.maxSize).toBe(400_000);
    });

    it('should parse --maxsize with space format', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--maxsize', '500000'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.maxSize).toBe(500_000);
    });

    it('should parse --maxgzipsize with equals format', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--maxgzipsize=150000'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.maxGzipSize).toBe(150_000);
    });

    it('should parse --maxgzipsize with space format', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--maxgzipsize', '200000'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.maxGzipSize).toBe(200_000);
    });

    it('should reject non-numeric --maxsize', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--maxsize=abc'];

      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow(
        '--maxsize must be a positive number with optional k/K (×1024) or m/M (×1024²) suffix: abc'
      );
    });

    it('should reject negative --maxsize', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--maxsize=-100'];

      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow(
        '--maxsize must be a positive number with optional k/K (×1024) or m/M (×1024²) suffix: -100'
      );
    });

    it('should reject zero --maxsize', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--maxsize=0'];

      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow('--maxsize must be a positive integer: 0');
    });

    it('should reject non-numeric --maxgzipsize', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--maxgzipsize=xyz'];

      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow(
        '--maxgzipsize must be a positive number with optional k/K (×1024) or m/M (×1024²) suffix: xyz'
      );
    });

    it('should have undefined maxSize by default', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.maxSize).toBeUndefined();
    });

    it('should have undefined maxGzipSize by default', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.maxGzipSize).toBeUndefined();
    });

    it('should parse --maxsize with k suffix', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--maxsize=400k'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.maxSize).toBe(409_600); // 400 * 1024
    });

    it('should parse --maxsize with K suffix (uppercase)', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--maxsize=400K'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.maxSize).toBe(409_600); // 400 * 1024
    });

    it('should parse --maxsize with m suffix', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--maxsize=1m'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.maxSize).toBe(1_048_576); // 1 * 1024 * 1024
    });

    it('should parse --maxsize with M suffix (uppercase)', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--maxsize=2M'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.maxSize).toBe(2_097_152); // 2 * 1024 * 1024
    });

    it('should parse --maxsize with decimal and k suffix', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--maxsize=1.5k'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.maxSize).toBe(1536); // 1.5 * 1024
    });

    it('should parse --maxsize with decimal and m suffix', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--maxsize=1.5m'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.maxSize).toBe(1_572_864); // 1.5 * 1024 * 1024
    });

    it('should parse --maxgzipsize with k suffix', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--maxgzipsize=150k'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.maxGzipSize).toBe(153_600); // 150 * 1024
    });

    it('should parse --maxgzipsize with m suffix', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--maxgzipsize=1m'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.maxGzipSize).toBe(1_048_576); // 1 * 1024 * 1024
    });

    it('should reject invalid suffix (g)', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--maxsize=400g'];

      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow(
        '--maxsize must be a positive number with optional k/K (×1024) or m/M (×1024²) suffix: 400g'
      );
    });

    it('should parse --maxsize with space format and k suffix', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--maxsize', '500k'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.maxSize).toBe(512_000); // 500 * 1024
    });
  });

  describe('required arguments', () => {
    it('should exit when sourcepath is missing', async () => {
      process.argv = ['node', 'script.js'];

      const { parseArguments } = await import('../../src/commandLine');
      parseArguments();

      expect(console.error).toHaveBeenCalledWith(
        'Error: --sourcepath is required (can be specified in RC file or CLI)'
      );
      expect(process.exit).toHaveBeenCalledWith(1);
    });
  });

  describe('RC file support', () => {
    describe('RC file discovery', () => {
      it('should load RC file from current directory', async () => {
        const mockRcContent = JSON.stringify({
          engine: 'async',
          sourcepath: '/test/dist',
          etag: 'always'
        });

        const fsModule = await import('node:fs');
        vi.mocked(fsModule.existsSync).mockImplementation((path) => {
          return path === '/test/dist' ? true : Boolean(path.toString().includes('.svelteesp32rc.json'));
        });
        vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);
        vi.mocked(fsModule.statSync).mockReturnValue({ isDirectory: () => true } as fs.Stats);

        process.argv = ['node', 'script.js'];

        const { parseArguments } = await import('../../src/commandLine');
        const commandLine = parseArguments();

        expect(commandLine.engine).toBe('async');
        expect(commandLine.etag).toBe('always');
        expect(console.log).toHaveBeenCalledWith(expect.stringContaining('Using config from:'));
      });

      it('should prefer .svelteesp32rc.json over .svelteesp32rc', async () => {
        const mockRcContent = JSON.stringify({ engine: 'async', sourcepath: '/test/dist' });

        const fsModule = await import('node:fs');
        vi.mocked(fsModule.existsSync).mockImplementation((path) => {
          const pathString = path.toString();
          return pathString.includes('.svelteesp32rc.json') || pathString.includes('.svelteesp32rc')
            ? true
            : pathString === '/test/dist';
        });
        vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);
        vi.mocked(fsModule.statSync).mockReturnValue({ isDirectory: () => true } as fs.Stats);

        process.argv = ['node', 'script.js'];

        const { parseArguments } = await import('../../src/commandLine');
        const commandLine = parseArguments();

        expect(commandLine.engine).toBe('async');
      });

      it('should load RC file from home directory when not in current directory', async () => {
        const mockRcContent = JSON.stringify({ engine: 'espidf', sourcepath: '/test/dist' });

        const fsModule = await import('node:fs');
        const osModule = await import('node:os');
        vi.mocked(osModule.homedir).mockReturnValue('/home/user');
        vi.mocked(fsModule.existsSync).mockImplementation((path) => {
          const pathString = path.toString();
          return pathString.includes('/home/user/.svelteesp32rc.json') ? true : pathString === '/test/dist';
        });
        vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);
        vi.mocked(fsModule.statSync).mockReturnValue({ isDirectory: () => true } as fs.Stats);

        process.argv = ['node', 'script.js'];

        const { parseArguments } = await import('../../src/commandLine');
        const commandLine = parseArguments();

        expect(commandLine.engine).toBe('espidf');
      });

      it('should use custom config path when --config specified', async () => {
        const mockRcContent = JSON.stringify({ engine: 'async', sourcepath: '/test/dist' });

        const fsModule = await import('node:fs');
        vi.mocked(fsModule.existsSync).mockImplementation((path) => {
          return path === '/custom/config.json' || path === '/test/dist';
        });
        vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);
        vi.mocked(fsModule.statSync).mockReturnValue({ isDirectory: () => true } as fs.Stats);

        process.argv = ['node', 'script.js', '--config=/custom/config.json'];

        const { parseArguments } = await import('../../src/commandLine');
        const commandLine = parseArguments();

        expect(commandLine.engine).toBe('async');
      });

      it('should throw error when custom config file not found', async () => {
        const fsModule = await import('node:fs');
        vi.mocked(fsModule.existsSync).mockReturnValue(false);

        process.argv = ['node', 'script.js', '--config=/missing/config.json'];

        const { parseArguments } = await import('../../src/commandLine');
        expect(() => parseArguments()).toThrow('Config file not found: /missing/config.json');
      });
    });

    describe('CLI override', () => {
      it('should override RC file values with CLI arguments', async () => {
        const mockRcContent = JSON.stringify({
          engine: 'async',
          sourcepath: '/test/dist',
          etag: 'never',
          outputfile: 'rc-output.h'
        });

        const fsModule = await import('node:fs');
        vi.mocked(fsModule.existsSync).mockReturnValue(true);
        vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);
        vi.mocked(fsModule.statSync).mockReturnValue({ isDirectory: () => true } as fs.Stats);

        process.argv = ['node', 'script.js', '--etag=always', '--outputfile=cli-output.h'];

        const { parseArguments } = await import('../../src/commandLine');
        const commandLine = parseArguments();

        expect(commandLine.engine).toBe('async'); // From RC
        expect(commandLine.sourcepath).toBe('/test/dist'); // From RC
        expect(commandLine.etag).toBe('always'); // Overridden by CLI
        expect(commandLine.outputfile).toBe('cli-output.h'); // Overridden by CLI
      });

      it('should allow sourcepath from RC file only', async () => {
        const mockRcContent = JSON.stringify({ sourcepath: '/test/dist' });

        const fsModule = await import('node:fs');
        vi.mocked(fsModule.existsSync).mockReturnValue(true);
        vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);
        vi.mocked(fsModule.statSync).mockReturnValue({ isDirectory: () => true } as fs.Stats);

        process.argv = ['node', 'script.js'];

        const { parseArguments } = await import('../../src/commandLine');
        const commandLine = parseArguments();

        expect(commandLine.sourcepath).toBe('/test/dist');
      });
    });

    describe('Exclude pattern replace mode', () => {
      it('should use empty exclude patterns when no RC or CLI exclude', async () => {
        process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];

        const { parseArguments } = await import('../../src/commandLine');
        const commandLine = parseArguments();

        expect(commandLine.exclude).toEqual([]);
      });

      it('should replace defaults with RC exclude patterns', async () => {
        const mockRcContent = JSON.stringify({
          sourcepath: '/test/dist',
          exclude: ['*.map', '*.md']
        });

        const fsModule = await import('node:fs');
        vi.mocked(fsModule.existsSync).mockReturnValue(true);
        vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);
        vi.mocked(fsModule.statSync).mockReturnValue({ isDirectory: () => true } as fs.Stats);

        process.argv = ['node', 'script.js'];

        const { parseArguments } = await import('../../src/commandLine');
        const commandLine = parseArguments();

        expect(commandLine.exclude).toContain('*.map');
        expect(commandLine.exclude).toContain('*.md');
        expect(commandLine.exclude).not.toContain('.DS_Store');
      });

      it('should replace RC exclude patterns with CLI exclude', async () => {
        const mockRcContent = JSON.stringify({
          sourcepath: '/test/dist',
          exclude: ['*.map', '*.md']
        });

        const fsModule = await import('node:fs');
        vi.mocked(fsModule.existsSync).mockReturnValue(true);
        vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);
        vi.mocked(fsModule.statSync).mockReturnValue({ isDirectory: () => true } as fs.Stats);

        process.argv = ['node', 'script.js', '--exclude=*.txt'];

        const { parseArguments } = await import('../../src/commandLine');
        const commandLine = parseArguments();

        expect(commandLine.exclude).toContain('*.txt'); // From CLI
        expect(commandLine.exclude).not.toContain('*.map'); // RC replaced
        expect(commandLine.exclude).not.toContain('.DS_Store');
      });
    });

    describe('RC file validation', () => {
      it('should throw error for invalid JSON', async () => {
        const fsModule = await import('node:fs');
        vi.mocked(fsModule.existsSync).mockReturnValue(true);
        vi.mocked(fsModule.readFileSync).mockReturnValue('{ invalid json }');

        process.argv = ['node', 'script.js'];

        const { parseArguments } = await import('../../src/commandLine');
        expect(() => parseArguments()).toThrow('Invalid JSON in RC file');
      });

      it('should validate engine values from RC file', async () => {
        const mockRcContent = JSON.stringify({
          sourcepath: '/test/dist',
          engine: 'invalid'
        });

        const fsModule = await import('node:fs');
        vi.mocked(fsModule.existsSync).mockReturnValue(true);
        vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);

        process.argv = ['node', 'script.js'];

        const { parseArguments } = await import('../../src/commandLine');
        parseArguments();

        expect(console.error).toHaveBeenCalled();
        const errorMessage = vi.mocked(console.error).mock.calls[0]?.[0];
        expect(errorMessage).toContain('[ERROR]');
        expect(errorMessage).toContain('Invalid engine');
        expect(errorMessage).toContain("'invalid'");
        expect(process.exit).toHaveBeenCalledWith(1);
      });

      it('should validate etag tri-state values from RC file', async () => {
        const mockRcContent = JSON.stringify({
          sourcepath: '/test/dist',
          etag: 'invalid'
        });

        const fsModule = await import('node:fs');
        vi.mocked(fsModule.existsSync).mockReturnValue(true);
        vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);

        process.argv = ['node', 'script.js'];

        const { parseArguments } = await import('../../src/commandLine');
        expect(() => parseArguments()).toThrow('Invalid etag: invalid');
      });

      it('should validate cachetime is a number in RC file', async () => {
        const mockRcContent = JSON.stringify({
          sourcepath: '/test/dist',
          cachetime: 'notanumber'
        });

        const fsModule = await import('node:fs');
        vi.mocked(fsModule.existsSync).mockReturnValue(true);
        vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);

        process.argv = ['node', 'script.js'];

        const { parseArguments } = await import('../../src/commandLine');
        expect(() => parseArguments()).toThrow('Invalid cachetime in RC file');
      });

      it('should reject a fractional cachetime in RC file', async () => {
        const fsModule = await import('node:fs');
        vi.mocked(fsModule.existsSync).mockReturnValue(true);
        vi.mocked(fsModule.readFileSync).mockReturnValue(JSON.stringify({ sourcepath: '/test/dist', cachetime: 1.5 }));

        process.argv = ['node', 'script.js'];

        const { parseArguments } = await import('../../src/commandLine');
        expect(() => parseArguments()).toThrow('Invalid cachetime in RC file: 1.5 (must be a whole number of seconds)');
      });

      it('should validate version in RC file', async () => {
        const fsModule = await import('node:fs');
        vi.mocked(fsModule.existsSync).mockReturnValue(true);
        vi.mocked(fsModule.readFileSync).mockReturnValue(
          JSON.stringify({ sourcepath: '/test/dist', version: 'v1"; evil' })
        );

        process.argv = ['node', 'script.js'];

        const { parseArguments } = await import('../../src/commandLine');
        expect(() => parseArguments()).toThrow('version must only contain word characters');
      });

      it('should validate exclude is an array in RC file', async () => {
        const mockRcContent = JSON.stringify({
          sourcepath: '/test/dist',
          exclude: '*.map'
        });

        const fsModule = await import('node:fs');
        vi.mocked(fsModule.existsSync).mockReturnValue(true);
        vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);

        process.argv = ['node', 'script.js'];

        const { parseArguments } = await import('../../src/commandLine');
        expect(() => parseArguments()).toThrow("'exclude' in RC file must be an array");
      });

      it('should accept $schema in RC file without warning', async () => {
        const mockRcContent = JSON.stringify({
          $schema: './node_modules/svelteesp32/svelteesp32.schema.json',
          sourcepath: '/test/dist'
        });

        const fsModule = await import('node:fs');
        vi.mocked(fsModule.existsSync).mockReturnValue(true);
        vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);
        vi.mocked(fsModule.statSync).mockReturnValue({ isDirectory: () => true } as fs.Stats);

        process.argv = ['node', 'script.js'];

        const { parseArguments } = await import('../../src/commandLine');
        parseArguments();

        expect(console.warn).not.toHaveBeenCalledWith(expect.stringContaining('Unknown property'));
      });

      it('should warn about unknown properties in RC file', async () => {
        const mockRcContent = JSON.stringify({
          sourcepath: '/test/dist',
          unknownProp: 'value',
          anotherUnknown: 'test'
        });

        const fsModule = await import('node:fs');
        vi.mocked(fsModule.existsSync).mockReturnValue(true);
        vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);
        vi.mocked(fsModule.statSync).mockReturnValue({ isDirectory: () => true } as fs.Stats);

        process.argv = ['node', 'script.js'];

        const { parseArguments } = await import('../../src/commandLine');
        parseArguments();

        expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("Unknown property 'unknownProp'"));
        expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("Unknown property 'anotherUnknown'"));
      });

      it('should load basepath from RC file', async () => {
        const mockRcContent = JSON.stringify({
          sourcepath: '/test/dist',
          basepath: '/admin'
        });

        const fsModule = await import('node:fs');
        vi.mocked(fsModule.existsSync).mockReturnValue(true);
        vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);
        vi.mocked(fsModule.statSync).mockReturnValue({ isDirectory: () => true } as fs.Stats);

        process.argv = ['node', 'script.js'];

        const { parseArguments } = await import('../../src/commandLine');
        const commandLine = parseArguments();

        expect(commandLine.basePath).toBe('/admin');
      });

      it('should validate basepath from RC file', async () => {
        const mockRcContent = JSON.stringify({
          sourcepath: '/test/dist',
          basepath: 'invalid'
        });

        const fsModule = await import('node:fs');
        vi.mocked(fsModule.existsSync).mockReturnValue(true);
        vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);
        vi.mocked(fsModule.statSync).mockReturnValue({ isDirectory: () => true } as fs.Stats);

        process.argv = ['node', 'script.js'];

        const { parseArguments } = await import('../../src/commandLine');
        expect(() => parseArguments()).toThrow('basePath must start with /: invalid');
      });

      it('should load maxsize from RC file', async () => {
        const mockRcContent = JSON.stringify({
          sourcepath: '/test/dist',
          maxsize: 500_000
        });

        const fsModule = await import('node:fs');
        vi.mocked(fsModule.existsSync).mockReturnValue(true);
        vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);
        vi.mocked(fsModule.statSync).mockReturnValue({ isDirectory: () => true } as fs.Stats);

        process.argv = ['node', 'script.js'];

        const { parseArguments } = await import('../../src/commandLine');
        const commandLine = parseArguments();

        expect(commandLine.maxSize).toBe(500_000);
      });

      it('should load maxgzipsize from RC file', async () => {
        const mockRcContent = JSON.stringify({
          sourcepath: '/test/dist',
          maxgzipsize: 200_000
        });

        const fsModule = await import('node:fs');
        vi.mocked(fsModule.existsSync).mockReturnValue(true);
        vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);
        vi.mocked(fsModule.statSync).mockReturnValue({ isDirectory: () => true } as fs.Stats);

        process.argv = ['node', 'script.js'];

        const { parseArguments } = await import('../../src/commandLine');
        const commandLine = parseArguments();

        expect(commandLine.maxGzipSize).toBe(200_000);
      });

      it('should validate maxsize is a positive number in RC file', async () => {
        const mockRcContent = JSON.stringify({
          sourcepath: '/test/dist',
          maxsize: -100
        });

        const fsModule = await import('node:fs');
        vi.mocked(fsModule.existsSync).mockReturnValue(true);
        vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);

        process.argv = ['node', 'script.js'];

        const { parseArguments } = await import('../../src/commandLine');
        expect(() => parseArguments()).toThrow('Invalid maxsize in RC file');
      });

      it('should validate maxgzipsize is a positive number in RC file', async () => {
        const mockRcContent = JSON.stringify({
          sourcepath: '/test/dist',
          maxgzipsize: 0
        });

        const fsModule = await import('node:fs');
        vi.mocked(fsModule.existsSync).mockReturnValue(true);
        vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);

        process.argv = ['node', 'script.js'];

        const { parseArguments } = await import('../../src/commandLine');
        expect(() => parseArguments()).toThrow('Invalid maxgzipsize in RC file');
      });

      it('should validate maxsize is not an invalid string in RC file', async () => {
        const mockRcContent = JSON.stringify({
          sourcepath: '/test/dist',
          maxsize: 'notanumber'
        });

        const fsModule = await import('node:fs');
        vi.mocked(fsModule.existsSync).mockReturnValue(true);
        vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);

        process.argv = ['node', 'script.js'];

        const { parseArguments } = await import('../../src/commandLine');
        expect(() => parseArguments()).toThrow('Invalid maxsize in RC file');
      });

      it('should load maxsize with k suffix from RC file', async () => {
        const mockRcContent = JSON.stringify({
          sourcepath: '/test/dist',
          maxsize: '400k'
        });

        const fsModule = await import('node:fs');
        vi.mocked(fsModule.existsSync).mockReturnValue(true);
        vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);
        vi.mocked(fsModule.statSync).mockReturnValue({ isDirectory: () => true } as fs.Stats);

        process.argv = ['node', 'script.js'];

        const { parseArguments } = await import('../../src/commandLine');
        const commandLine = parseArguments();

        expect(commandLine.maxSize).toBe(409_600); // 400 * 1024
      });

      it('should load maxsize with m suffix from RC file', async () => {
        const mockRcContent = JSON.stringify({
          sourcepath: '/test/dist',
          maxsize: '1.5m'
        });

        const fsModule = await import('node:fs');
        vi.mocked(fsModule.existsSync).mockReturnValue(true);
        vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);
        vi.mocked(fsModule.statSync).mockReturnValue({ isDirectory: () => true } as fs.Stats);

        process.argv = ['node', 'script.js'];

        const { parseArguments } = await import('../../src/commandLine');
        const commandLine = parseArguments();

        expect(commandLine.maxSize).toBe(1_572_864); // 1.5 * 1024 * 1024
      });

      it('should load maxgzipsize with k suffix from RC file', async () => {
        const mockRcContent = JSON.stringify({
          sourcepath: '/test/dist',
          maxgzipsize: '150k'
        });

        const fsModule = await import('node:fs');
        vi.mocked(fsModule.existsSync).mockReturnValue(true);
        vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);
        vi.mocked(fsModule.statSync).mockReturnValue({ isDirectory: () => true } as fs.Stats);

        process.argv = ['node', 'script.js'];

        const { parseArguments } = await import('../../src/commandLine');
        const commandLine = parseArguments();

        expect(commandLine.maxGzipSize).toBe(153_600); // 150 * 1024
      });

      it('should reject invalid suffix in maxsize from RC file', async () => {
        const mockRcContent = JSON.stringify({
          sourcepath: '/test/dist',
          maxsize: '400g'
        });

        const fsModule = await import('node:fs');
        vi.mocked(fsModule.existsSync).mockReturnValue(true);
        vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);

        process.argv = ['node', 'script.js'];

        const { parseArguments } = await import('../../src/commandLine');
        expect(() => parseArguments()).toThrow(
          'Invalid maxsize in RC file: 400g (must be a positive number with optional k/m suffix)'
        );
      });

      it('should load noindexcheck from RC file', async () => {
        const mockRcContent = JSON.stringify({
          sourcepath: '/test/dist',
          noindexcheck: true
        });

        const fsModule = await import('node:fs');
        vi.mocked(fsModule.existsSync).mockReturnValue(true);
        vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);
        vi.mocked(fsModule.statSync).mockReturnValue({ isDirectory: () => true } as fs.Stats);

        process.argv = ['node', 'script.js'];

        const { parseArguments } = await import('../../src/commandLine');
        const commandLine = parseArguments();

        expect(commandLine.noIndexCheck).toBe(true);
      });

      it('should validate noindexcheck is a boolean in RC file', async () => {
        const mockRcContent = JSON.stringify({
          sourcepath: '/test/dist',
          noindexcheck: 'yes'
        });

        const fsModule = await import('node:fs');
        vi.mocked(fsModule.existsSync).mockReturnValue(true);
        vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);

        process.argv = ['node', 'script.js'];

        const { parseArguments } = await import('../../src/commandLine');
        expect(() => parseArguments()).toThrow('Invalid noindexcheck in RC file: yes (must be boolean)');
      });

      it('should allow CLI --noindexcheck to override RC file noindexcheck=false', async () => {
        const mockRcContent = JSON.stringify({
          sourcepath: '/test/dist',
          noindexcheck: false
        });

        const fsModule = await import('node:fs');
        vi.mocked(fsModule.existsSync).mockReturnValue(true);
        vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);
        vi.mocked(fsModule.statSync).mockReturnValue({ isDirectory: () => true } as fs.Stats);

        process.argv = ['node', 'script.js', '--noindexcheck'];

        const { parseArguments } = await import('../../src/commandLine');
        const commandLine = parseArguments();

        expect(commandLine.noIndexCheck).toBe(true);
      });

      it('should load spa from RC file', async () => {
        const mockRcContent = JSON.stringify({
          sourcepath: '/test/dist',
          spa: true
        });

        const fsModule = await import('node:fs');
        vi.mocked(fsModule.existsSync).mockReturnValue(true);
        vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);
        vi.mocked(fsModule.statSync).mockReturnValue({ isDirectory: () => true } as fs.Stats);

        process.argv = ['node', 'script.js'];

        const { parseArguments } = await import('../../src/commandLine');
        const commandLine = parseArguments();

        expect(commandLine.spa).toBe(true);
      });

      it('should validate spa is a boolean in RC file', async () => {
        const mockRcContent = JSON.stringify({
          sourcepath: '/test/dist',
          spa: 'yes'
        });

        const fsModule = await import('node:fs');
        vi.mocked(fsModule.existsSync).mockReturnValue(true);
        vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);

        process.argv = ['node', 'script.js'];

        const { parseArguments } = await import('../../src/commandLine');
        expect(() => parseArguments()).toThrow('Invalid spa in RC file: yes (must be boolean)');
      });
    });

    describe('npm variable interpolation', () => {
      describe('getNpmPackageVariable', () => {
        const mockPackageJson = {
          name: 'svelteesp32',
          version: '1.12.1',
          author: 'BCsabaEngine',
          repository: {
            type: 'git',
            url: 'https://github.com/BCsabaEngine/svelteesp32.git'
          },
          keywords: ['svelte', 'esp32'],
          engines: {
            node: '>=20'
          }
        };

        beforeEach(async () => {
          vi.resetModules();
          const fsModule = await import('node:fs');
          vi.mocked(fsModule.existsSync).mockReturnValue(false);
          vi.mocked(fsModule.readFileSync).mockReturnValue('{}');
        });

        it('should extract simple field (version)', async () => {
          process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];
          const { getNpmPackageVariable } = await import('../../src/commandLine');
          const result = getNpmPackageVariable(mockPackageJson, '$npm_package_version');
          expect(result).toBe('1.12.1');
        });

        it('should extract simple field (name)', async () => {
          process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];
          const { getNpmPackageVariable } = await import('../../src/commandLine');
          const result = getNpmPackageVariable(mockPackageJson, '$npm_package_name');
          expect(result).toBe('svelteesp32');
        });

        it('should extract nested field (repository.type)', async () => {
          process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];
          const { getNpmPackageVariable } = await import('../../src/commandLine');
          const result = getNpmPackageVariable(mockPackageJson, '$npm_package_repository_type');
          expect(result).toBe('git');
        });

        it('should extract deep nested field (repository.url)', async () => {
          process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];
          const { getNpmPackageVariable } = await import('../../src/commandLine');
          const result = getNpmPackageVariable(mockPackageJson, '$npm_package_repository_url');
          expect(result).toBe('https://github.com/BCsabaEngine/svelteesp32.git');
        });

        it('should return undefined for non-existent field', async () => {
          process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];
          const { getNpmPackageVariable } = await import('../../src/commandLine');
          const result = getNpmPackageVariable(mockPackageJson, '$npm_package_nonexistent');
          expect(result).toBeUndefined();
        });

        it('should return undefined for variable without prefix', async () => {
          process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];
          const { getNpmPackageVariable } = await import('../../src/commandLine');
          const result = getNpmPackageVariable(mockPackageJson, 'version');
          expect(result).toBeUndefined();
        });

        it('should convert non-string values to strings', async () => {
          process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];
          const { getNpmPackageVariable } = await import('../../src/commandLine');
          const packageJsonWithNumber = { count: 42 };
          const result = getNpmPackageVariable(packageJsonWithNumber, '$npm_package_count');
          expect(result).toBe('42');
        });

        it('should handle null values', async () => {
          process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];
          const { getNpmPackageVariable } = await import('../../src/commandLine');
          const packageJsonWithNull = { field: undefined };
          const result = getNpmPackageVariable(packageJsonWithNull, '$npm_package_field');
          expect(result).toBeUndefined();
        });

        it('should handle undefined values', async () => {
          process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];
          const { getNpmPackageVariable } = await import('../../src/commandLine');
          const result = getNpmPackageVariable(mockPackageJson, '$npm_package_undefined_field');
          expect(result).toBeUndefined();
        });
      });

      describe('hasNpmVariables', () => {
        beforeEach(async () => {
          vi.resetModules();
          const fsModule = await import('node:fs');
          vi.mocked(fsModule.existsSync).mockReturnValue(false);
          vi.mocked(fsModule.readFileSync).mockReturnValue('{}');
        });

        it('should return false when no variables present', async () => {
          process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];
          const { hasNpmVariables } = await import('../../src/commandLine');
          const config = {
            engine: 'psychic' as const,
            sourcepath: './dist',
            outputfile: './output.h'
          };
          expect(hasNpmVariables(config)).toBe(false);
        });

        it('should return true when variable in version', async () => {
          process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];
          const { hasNpmVariables } = await import('../../src/commandLine');
          const config = {
            version: 'v$npm_package_version'
          };
          expect(hasNpmVariables(config)).toBe(true);
        });

        it('should return true when variable in sourcepath', async () => {
          process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];
          const { hasNpmVariables } = await import('../../src/commandLine');
          const config = {
            sourcepath: './$npm_package_name/dist'
          };
          expect(hasNpmVariables(config)).toBe(true);
        });

        it('should return true when variable in define', async () => {
          process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];
          const { hasNpmVariables } = await import('../../src/commandLine');
          const config = {
            define: '$npm_package_name_STATIC'
          };
          expect(hasNpmVariables(config)).toBe(true);
        });

        it('should return true when variable in exclude array', async () => {
          process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];
          const { hasNpmVariables } = await import('../../src/commandLine');
          const config = {
            exclude: ['*.map', '$npm_package_name.test.js']
          };
          expect(hasNpmVariables(config)).toBe(true);
        });

        it('should return true when variable in basepath', async () => {
          process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];
          const { hasNpmVariables } = await import('../../src/commandLine');
          const config = {
            basepath: '/$npm_package_name'
          };
          expect(hasNpmVariables(config)).toBe(true);
        });

        it('should return true for multiple fields with variables', async () => {
          process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];
          const { hasNpmVariables } = await import('../../src/commandLine');
          const config = {
            version: 'v$npm_package_version',
            define: '$npm_package_name',
            exclude: ['$npm_package_name/**/*']
          };
          expect(hasNpmVariables(config)).toBe(true);
        });
      });

      describe('interpolateNpmVariables', () => {
        beforeEach(async () => {
          vi.resetModules();
          const fsModule = await import('node:fs');
          vi.mocked(fsModule.existsSync).mockReturnValue(false);
          vi.mocked(fsModule.readFileSync).mockReturnValue('{}');
        });

        it('should return config unchanged when no variables present', async () => {
          const fsModule = await import('node:fs');
          vi.mocked(fsModule.existsSync).mockReturnValue(true);
          vi.mocked(fsModule.statSync).mockReturnValue({ isDirectory: () => true } as fs.Stats);

          process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];
          const { interpolateNpmVariables } = await import('../../src/commandLine');
          const config = {
            engine: 'psychic' as const,
            sourcepath: './dist',
            outputfile: './output.h'
          };
          const result = interpolateNpmVariables(config, '/test/.svelteesp32rc.json');
          expect(result).toEqual(config);
        });

        it('should interpolate version field', async () => {
          const fsModule = await import('node:fs');
          vi.mocked(fsModule.existsSync).mockReturnValue(true);
          vi.mocked(fsModule.readFileSync).mockImplementation((path) => {
            return path.toString().includes('package.json')
              ? JSON.stringify({ name: 'testapp', version: '1.2.3' })
              : '{}';
          });

          const { interpolateNpmVariables } = await import('../../src/commandLine');
          const config = {
            version: 'v$npm_package_version'
          };
          const result = interpolateNpmVariables(config, '/test/.svelteesp32rc.json');
          expect(result.version).toBe('v1.2.3');
        });

        it('should interpolate multiple fields', async () => {
          const fsModule = await import('node:fs');
          vi.mocked(fsModule.existsSync).mockReturnValue(true);
          vi.mocked(fsModule.readFileSync).mockImplementation((path) => {
            return path.toString().includes('package.json')
              ? JSON.stringify({ name: 'testapp', version: '1.2.3' })
              : '{}';
          });

          const { interpolateNpmVariables } = await import('../../src/commandLine');
          const config = {
            version: 'v$npm_package_version',
            define: '$npm_package_name_STATIC',
            outputfile: './$npm_package_name.h'
          };
          const result = interpolateNpmVariables(config, '/test/.svelteesp32rc.json');
          expect(result.version).toBe('v1.2.3');
          expect(result.define).toBe('testapp_STATIC');
          expect(result.outputfile).toBe('./testapp.h');
        });

        it('should interpolate exclude array patterns', async () => {
          const fsModule = await import('node:fs');
          vi.mocked(fsModule.existsSync).mockReturnValue(true);
          vi.mocked(fsModule.readFileSync).mockImplementation((path) => {
            return path.toString().includes('package.json')
              ? JSON.stringify({ name: 'testapp', version: '1.2.3' })
              : '{}';
          });

          const { interpolateNpmVariables } = await import('../../src/commandLine');
          const config = {
            exclude: ['*.map', '$npm_package_name/**/*.test.js']
          };
          const result = interpolateNpmVariables(config, '/test/.svelteesp32rc.json');
          expect(result.exclude).toEqual(['*.map', 'testapp/**/*.test.js']);
        });

        it('should interpolate basepath field', async () => {
          const fsModule = await import('node:fs');
          vi.mocked(fsModule.existsSync).mockReturnValue(true);
          vi.mocked(fsModule.readFileSync).mockImplementation((path) => {
            return path.toString().includes('package.json')
              ? JSON.stringify({ name: 'testapp', version: '1.2.3' })
              : '{}';
          });

          const { interpolateNpmVariables } = await import('../../src/commandLine');
          const config = {
            basepath: '/$npm_package_name'
          };
          const result = interpolateNpmVariables(config, '/test/.svelteesp32rc.json');
          expect(result.basepath).toBe('/testapp');
        });

        it('should handle mixed static and variable content', async () => {
          const fsModule = await import('node:fs');
          vi.mocked(fsModule.existsSync).mockReturnValue(true);
          vi.mocked(fsModule.readFileSync).mockImplementation((path) => {
            return path.toString().includes('package.json')
              ? JSON.stringify({ name: 'testapp', version: '1.2.3' })
              : '{}';
          });

          const { interpolateNpmVariables } = await import('../../src/commandLine');
          const config = {
            version: '$npm_package_name-v$npm_package_version-release'
          };
          const result = interpolateNpmVariables(config, '/test/.svelteesp32rc.json');
          expect(result.version).toBe('testapp-v1.2.3-release');
        });

        it('should leave unknown variables unchanged', async () => {
          const fsModule = await import('node:fs');
          vi.mocked(fsModule.existsSync).mockReturnValue(true);
          vi.mocked(fsModule.readFileSync).mockImplementation((path) => {
            return path.toString().includes('package.json')
              ? JSON.stringify({ name: 'testapp', version: '1.2.3' })
              : '{}';
          });

          const { interpolateNpmVariables } = await import('../../src/commandLine');
          const config = {
            version: 'v$npm_package_unknown_field'
          };
          const result = interpolateNpmVariables(config, '/test/.svelteesp32rc.json');
          expect(result.version).toBe('v$npm_package_unknown_field');
        });

        it('should throw error when variables present but package.json not found', async () => {
          process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];

          const fsModule = await import('node:fs');
          vi.mocked(fsModule.existsSync).mockImplementation((path) => {
            if (path === '/test/dist') return true; // sourcepath exists
            if (path.toString().includes('package.json')) return false; // package.json does not exist
            return false;
          });
          vi.mocked(fsModule.statSync).mockReturnValue({ isDirectory: () => true } as fs.Stats);

          const { interpolateNpmVariables } = await import('../../src/commandLine');
          const config = {
            version: 'v$npm_package_version'
          };

          expect(() => interpolateNpmVariables(config, '/test/.svelteesp32rc.json')).toThrow(
            'RC file uses npm package variables but package.json not found'
          );
        });

        it('should list affected fields in error message', async () => {
          process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];

          const fsModule = await import('node:fs');
          vi.mocked(fsModule.existsSync).mockImplementation((path) => {
            if (path === '/test/dist') return true; // sourcepath exists
            if (path.toString().includes('package.json')) return false; // package.json does not exist
            return false;
          });
          vi.mocked(fsModule.statSync).mockReturnValue({ isDirectory: () => true } as fs.Stats);

          const { interpolateNpmVariables } = await import('../../src/commandLine');
          const config = {
            version: 'v$npm_package_version',
            define: '$npm_package_name'
          };

          expect(() => interpolateNpmVariables(config, '/test/.svelteesp32rc.json')).toThrow('version, define');
        });

        it('should list exclude array fields in error message when package.json not found', async () => {
          process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];

          const fsModule = await import('node:fs');
          vi.mocked(fsModule.existsSync).mockImplementation((path) => {
            if (path === '/test/dist') return true;
            if (path.toString().includes('package.json')) return false;
            return false;
          });
          vi.mocked(fsModule.statSync).mockReturnValue({ isDirectory: () => true } as fs.Stats);

          const { interpolateNpmVariables } = await import('../../src/commandLine');
          const config = {
            exclude: ['*.map', '$npm_package_name/**/*.test.js']
          };

          expect(() => interpolateNpmVariables(config, '/test/.svelteesp32rc.json')).toThrow('exclude[1]');
        });

        it('should list espmethod and basepath in error message when package.json not found', async () => {
          process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];

          const fsModule = await import('node:fs');
          vi.mocked(fsModule.existsSync).mockImplementation((path) => {
            if (path === '/test/dist') return true;
            if (path.toString().includes('package.json')) return false;
            return false;
          });
          vi.mocked(fsModule.statSync).mockReturnValue({ isDirectory: () => true } as fs.Stats);

          const { interpolateNpmVariables } = await import('../../src/commandLine');
          const config = {
            espmethod: '$npm_package_name_init',
            basepath: '/$npm_package_name'
          };

          expect(() => interpolateNpmVariables(config, '/test/.svelteesp32rc.json')).toThrow('espmethod');
          expect(() => interpolateNpmVariables(config, '/test/.svelteesp32rc.json')).toThrow('basepath');
        });

        it('should handle nested package.json fields', async () => {
          const fsModule = await import('node:fs');
          vi.mocked(fsModule.existsSync).mockReturnValue(true);
          vi.mocked(fsModule.readFileSync).mockImplementation((path) => {
            return path.toString().includes('package.json')
              ? JSON.stringify({
                  name: 'testapp',
                  repository: { type: 'git', url: 'https://github.com/test/repo.git' }
                })
              : '{}';
          });

          const { interpolateNpmVariables } = await import('../../src/commandLine');
          const config = {
            version: '$npm_package_repository_type'
          };
          const result = interpolateNpmVariables(config, '/test/.svelteesp32rc.json');
          expect(result.version).toBe('git');
        });

        it('should throw error when package.json has invalid JSON', async () => {
          const fsModule = await import('node:fs');
          vi.mocked(fsModule.existsSync).mockReturnValue(true);
          vi.mocked(fsModule.readFileSync).mockImplementation((path) => {
            return path.toString().includes('package.json') ? '{ invalid json }' : '{}';
          });

          const { interpolateNpmVariables } = await import('../../src/commandLine');
          const config = {
            version: 'v$npm_package_version'
          };

          expect(() => interpolateNpmVariables(config, '/test/.svelteesp32rc.json')).toThrow(
            'Failed to parse package.json'
          );
        });
      });

      describe('RC file with npm variables integration', () => {
        it('should load RC file with interpolated variables', async () => {
          const mockRcContent = JSON.stringify({
            engine: 'psychic',
            sourcepath: '/test/dist',
            version: 'v$npm_package_version',
            define: '$npm_package_name'
          });

          const mockPackageJson = JSON.stringify({
            name: 'testapp',
            version: '2.0.0'
          });

          const fsModule = await import('node:fs');
          vi.mocked(fsModule.existsSync).mockImplementation((path) => {
            return path.toString().includes('package.json') || path.toString().includes('.svelteesp32rc')
              ? true
              : path === '/test/dist';
          });

          vi.mocked(fsModule.readFileSync).mockImplementation((path) => {
            if (path.toString().includes('package.json')) return mockPackageJson;
            return path.toString().includes('.svelteesp32rc') ? mockRcContent : '{}';
          });

          vi.mocked(fsModule.statSync).mockReturnValue({ isDirectory: () => true } as fs.Stats);

          process.argv = ['node', 'script.js'];

          const module = await import('../../src/commandLine');

          // The module should execute successfully with interpolated values
          expect(module).toBeDefined();
        });

        it('should fail when using variables without package.json', async () => {
          const mockRcContent = JSON.stringify({
            sourcepath: '/test/dist',
            version: 'v$npm_package_version'
          });

          const fsModule = await import('node:fs');
          vi.mocked(fsModule.existsSync).mockImplementation((path) => {
            // package.json doesn't exist
            return !path.toString().includes('package.json') && path.toString().includes('.svelteesp32rc');
          });

          vi.mocked(fsModule.readFileSync).mockImplementation((path) => {
            return path.toString().includes('.svelteesp32rc') ? mockRcContent : '{}';
          });

          process.argv = ['node', 'script.js'];

          const { parseArguments } = await import('../../src/commandLine');
          expect(() => parseArguments()).toThrow('RC file uses npm package variables but package.json not found');
        });
      });
    });
  });

  describe('parseSize', () => {
    beforeEach(async () => {
      vi.resetModules();
      const fsModule = await import('node:fs');
      vi.mocked(fsModule.existsSync).mockReturnValue(false);
      vi.mocked(fsModule.readFileSync).mockReturnValue('{}');
    });

    it('should parse plain integer', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];
      const { parseSize } = await import('../../src/commandLine');
      expect(parseSize('409600', 'test')).toBe(409_600);
    });

    it('should parse k suffix (lowercase)', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];
      const { parseSize } = await import('../../src/commandLine');
      expect(parseSize('400k', 'test')).toBe(409_600);
    });

    it('should parse K suffix (uppercase)', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];
      const { parseSize } = await import('../../src/commandLine');
      expect(parseSize('400K', 'test')).toBe(409_600);
    });

    it('should parse m suffix (lowercase)', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];
      const { parseSize } = await import('../../src/commandLine');
      expect(parseSize('1m', 'test')).toBe(1_048_576);
    });

    it('should parse M suffix (uppercase)', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];
      const { parseSize } = await import('../../src/commandLine');
      expect(parseSize('2M', 'test')).toBe(2_097_152);
    });

    it('should parse decimal with k suffix', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];
      const { parseSize } = await import('../../src/commandLine');
      expect(parseSize('1.5k', 'test')).toBe(1536);
    });

    it('should parse decimal with m suffix', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];
      const { parseSize } = await import('../../src/commandLine');
      expect(parseSize('1.5m', 'test')).toBe(1_572_864);
    });

    it('should round to nearest integer', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];
      const { parseSize } = await import('../../src/commandLine');
      // 1.7k = 1.7 * 1024 = 1740.8 → rounds to 1741
      expect(parseSize('1.7k', 'test')).toBe(1741);
    });

    it('should handle whitespace', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];
      const { parseSize } = await import('../../src/commandLine');
      expect(parseSize('  400k  ', 'test')).toBe(409_600);
    });

    it('should reject invalid suffix', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];
      const { parseSize } = await import('../../src/commandLine');
      expect(() => parseSize('400g', 'test')).toThrow(
        'test must be a positive number with optional k/K (×1024) or m/M (×1024²) suffix: 400g'
      );
    });

    it('should reject non-numeric value', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];
      const { parseSize } = await import('../../src/commandLine');
      expect(() => parseSize('abc', 'test')).toThrow(
        'test must be a positive number with optional k/K (×1024) or m/M (×1024²) suffix: abc'
      );
    });

    it('should reject zero', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];
      const { parseSize } = await import('../../src/commandLine');
      expect(() => parseSize('0', 'test')).toThrow('test must be a positive integer: 0');
    });

    it('should reject negative numbers', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];
      const { parseSize } = await import('../../src/commandLine');
      expect(() => parseSize('-100', 'test')).toThrow(
        'test must be a positive number with optional k/K (×1024) or m/M (×1024²) suffix: -100'
      );
    });

    it('should parse decimal without suffix', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];
      const { parseSize } = await import('../../src/commandLine');
      expect(parseSize('1024.5', 'test')).toBe(1025); // Rounds to nearest integer
    });
  });

  describe('formatConfig', () => {
    beforeEach(() => {
      vi.resetModules();
      process.argv = [
        'node',
        'script.js',
        '--engine=psychic',
        '--sourcepath=/test/dist',
        '--outputfile=/test/output.h'
      ];
      // Ensure the mocks return expected values
      vi.mocked(fs.readFileSync).mockReturnValue('{}');
      vi.mocked(fs.existsSync).mockReturnValue(false); // No RC file exists
    });

    it('should format basic configuration', async () => {
      const mockConfig: ICopyFilesArguments = {
        ...formatConfigDefaults,
        cachetime: 3600,
        exclude: []
      };

      const { formatConfig } = await import('../../src/commandLine');
      const result = formatConfig(mockConfig);

      expect(result).toContain('source=cli');
      expect(result).toContain('engine=psychic');
      expect(result).toContain(`sourcepath=${path.relative(process.cwd(), '/test/dist')}`);
      expect(result).toContain('outputfile=');
      expect(result).toContain('etag=');
      expect(result).toContain('gzip=');
      expect(result).toContain('cachetime=');
    });

    it('should include created when true', async () => {
      vi.resetModules();
      const mockConfig: ICopyFilesArguments = {
        ...formatConfigDefaults,
        cachetime: 3600,
        exclude: [],
        created: true
      };

      const { formatConfig } = await import('../../src/commandLine');
      const result = formatConfig(mockConfig);
      expect(result).toContain('created=true');
    });

    it('should omit created when false or undefined', async () => {
      vi.resetModules();
      const mockConfig: ICopyFilesArguments = {
        ...formatConfigDefaults,
        cachetime: 3600,
        exclude: []
      };

      const { formatConfig } = await import('../../src/commandLine');
      const result = formatConfig(mockConfig);
      expect(result).not.toContain('created=');
    });

    it('should include version when present', async () => {
      vi.resetModules();
      const mockConfig: ICopyFilesArguments = {
        ...formatConfigDefaults,
        cachetime: 3600,
        exclude: [],
        version: 'v1.2.3'
      };

      const { formatConfig } = await import('../../src/commandLine');
      const result = formatConfig(mockConfig);
      expect(result).toContain('version=v1.2.3');
    });

    it('should omit version when empty or undefined', async () => {
      vi.resetModules();
      const mockConfig: ICopyFilesArguments = {
        ...formatConfigDefaults,
        cachetime: 3600,
        exclude: []
      };

      const { formatConfig } = await import('../../src/commandLine');
      const result = formatConfig(mockConfig);
      expect(result).not.toContain('version=');
    });

    it('should include espmethod when present', async () => {
      vi.resetModules();
      const mockConfig: ICopyFilesArguments = {
        ...formatConfigDefaults,
        cachetime: 3600,
        exclude: [],
        espmethod: 'GET'
      };

      const { formatConfig } = await import('../../src/commandLine');
      const result = formatConfig(mockConfig);
      expect(result).toContain('espmethod=GET');
    });

    it('should include define when present', async () => {
      vi.resetModules();
      const mockConfig: ICopyFilesArguments = {
        ...formatConfigDefaults,
        cachetime: 3600,
        exclude: [],
        define: 'MY_DEFINE'
      };

      const { formatConfig } = await import('../../src/commandLine');
      const result = formatConfig(mockConfig);
      expect(result).toContain('define=MY_DEFINE');
    });

    it('should include basePath when present', async () => {
      vi.resetModules();
      const mockConfig: ICopyFilesArguments = {
        ...formatConfigDefaults,
        cachetime: 3600,
        exclude: [],
        basePath: '/admin'
      };

      const { formatConfig } = await import('../../src/commandLine');
      const result = formatConfig(mockConfig);
      expect(result).toContain('basePath=/admin');
    });

    it('should omit basePath when empty', async () => {
      vi.resetModules();
      const mockConfig: ICopyFilesArguments = {
        ...formatConfigDefaults,
        cachetime: 3600,
        exclude: [],
        basePath: ''
      };

      const { formatConfig } = await import('../../src/commandLine');
      const result = formatConfig(mockConfig);
      expect(result).not.toContain('basePath=');
    });

    it('should format exclude array correctly', async () => {
      vi.resetModules();
      const mockConfig: ICopyFilesArguments = {
        ...formatConfigDefaults,
        cachetime: 3600,
        exclude: ['*.map', '*.md']
      };

      const { formatConfig } = await import('../../src/commandLine');
      const result = formatConfig(mockConfig);
      expect(result).toContain('exclude=[*.map, *.md]');
    });

    it('should omit exclude when empty array', async () => {
      vi.resetModules();
      const mockConfig: ICopyFilesArguments = {
        ...formatConfigDefaults,
        cachetime: 3600,
        exclude: []
      };

      const { formatConfig } = await import('../../src/commandLine');
      const result = formatConfig(mockConfig);
      expect(result).not.toContain('exclude=');
    });

    it('should include maxSize when present', async () => {
      vi.resetModules();
      const mockConfig: ICopyFilesArguments = {
        ...formatConfigDefaults,
        cachetime: 3600,
        exclude: [],
        maxSize: 500_000
      };

      const { formatConfig } = await import('../../src/commandLine');
      const result = formatConfig(mockConfig);
      expect(result).toContain('maxSize=500000');
    });

    it('should include maxGzipSize when present', async () => {
      vi.resetModules();
      const mockConfig: ICopyFilesArguments = {
        ...formatConfigDefaults,
        cachetime: 3600,
        exclude: [],
        maxGzipSize: 200_000
      };

      const { formatConfig } = await import('../../src/commandLine');
      const result = formatConfig(mockConfig);
      expect(result).toContain('maxGzipSize=200000');
    });

    it('should omit maxSize when undefined', async () => {
      vi.resetModules();
      const mockConfig: ICopyFilesArguments = {
        ...formatConfigDefaults,
        cachetime: 3600,
        exclude: []
      };

      const { formatConfig } = await import('../../src/commandLine');
      const result = formatConfig(mockConfig);
      expect(result).not.toContain('maxSize=');
      expect(result).not.toContain('maxGzipSize=');
    });

    it('should handle all optional fields present', async () => {
      vi.resetModules();
      const mockConfig: ICopyFilesArguments = {
        ...formatConfigDefaults,
        cachetime: 3600,
        exclude: ['*.map'],
        created: true,
        version: 'v1.0.0',
        espmethod: 'GET',
        define: 'MY_APP'
      };

      const { formatConfig } = await import('../../src/commandLine');
      const result = formatConfig(mockConfig);
      expect(result).toContain('created=true');
      expect(result).toContain('version=v1.0.0');
      expect(result).toContain('espmethod=GET');
      expect(result).toContain('define=MY_APP');
      expect(result).toContain('exclude=[*.map]');
    });

    it('should handle all optional fields absent', async () => {
      vi.resetModules();
      const mockConfig: ICopyFilesArguments = {
        ...formatConfigDefaults,
        cachetime: 3600,
        exclude: []
      };

      const { formatConfig } = await import('../../src/commandLine');
      const result = formatConfig(mockConfig);
      expect(result).not.toContain('created=');
      expect(result).not.toContain('version=');
      expect(result).not.toContain('espmethod=');
      expect(result).not.toContain('define=');
      expect(result).not.toContain('exclude=');
    });

    it('should include cachetimeHtml when set', async () => {
      vi.resetModules();
      const mockConfig: ICopyFilesArguments = {
        ...formatConfigDefaults,
        cachetime: 0,
        cachetimeHtml: 0,
        exclude: []
      };

      const { formatConfig } = await import('../../src/commandLine');
      const result = formatConfig(mockConfig);
      expect(result).toContain('cachetimeHtml=0');
    });

    it('should include cachetimeAssets when set', async () => {
      vi.resetModules();
      const mockConfig: ICopyFilesArguments = {
        ...formatConfigDefaults,
        cachetime: 0,
        cachetimeAssets: 31_536_000,
        exclude: []
      };

      const { formatConfig } = await import('../../src/commandLine');
      const result = formatConfig(mockConfig);
      expect(result).toContain('cachetimeAssets=31536000');
    });

    it('should omit cachetimeHtml and cachetimeAssets when undefined', async () => {
      vi.resetModules();
      const mockConfig: ICopyFilesArguments = {
        ...formatConfigDefaults,
        cachetime: 3600,
        exclude: []
      };

      const { formatConfig } = await import('../../src/commandLine');
      const result = formatConfig(mockConfig);
      expect(result).not.toContain('cachetimeHtml=');
      expect(result).not.toContain('cachetimeAssets=');
    });
  });

  describe('cachetimehtml and cachetimeassets', () => {
    it('should parse --cachetimehtml with equals format', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--cachetimehtml=3600'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.cachetimeHtml).toBe(3600);
    });

    it('should parse --cachetimehtml with space format', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--cachetimehtml', '7200'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.cachetimeHtml).toBe(7200);
    });

    it('should parse --cachetimeassets with equals format', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--cachetimeassets=86400'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.cachetimeAssets).toBe(86_400);
    });

    it('should parse --cachetimeassets with space format', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--cachetimeassets', '31536000'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.cachetimeAssets).toBe(31_536_000);
    });

    it('should default cachetimeHtml to undefined', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.cachetimeHtml).toBeUndefined();
    });

    it('should default cachetimeAssets to undefined', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.cachetimeAssets).toBeUndefined();
    });

    it('should accept --cachetimehtml=0', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--cachetimehtml=0'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.cachetimeHtml).toBe(0);
    });

    it('should accept --cachetimeassets=0', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--cachetimeassets=0'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.cachetimeAssets).toBe(0);
    });

    it('should reject non-numeric --cachetimehtml', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--cachetimehtml=abc'];

      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow('Invalid cachetimehtml: abc');
    });

    it('should reject negative --cachetimehtml', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--cachetimehtml=-1'];

      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow('Invalid cachetimehtml: -1 (must be non-negative)');
    });

    it('should reject non-numeric --cachetimeassets', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--cachetimeassets=abc'];

      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow('Invalid cachetimeassets: abc');
    });

    it('should reject negative --cachetimeassets', async () => {
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist', '--cachetimeassets=-1'];

      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow('Invalid cachetimeassets: -1 (must be non-negative)');
    });

    it('should load cachetimehtml from RC file', async () => {
      const mockRcContent = JSON.stringify({ sourcepath: '/test/dist', cachetimehtml: 3600 });

      const fsModule = await import('node:fs');
      vi.mocked(fsModule.existsSync).mockReturnValue(true);
      vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);
      vi.mocked(fsModule.statSync).mockReturnValue({ isDirectory: () => true } as fs.Stats);

      process.argv = ['node', 'script.js'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.cachetimeHtml).toBe(3600);
    });

    it('should load cachetimeassets from RC file', async () => {
      const mockRcContent = JSON.stringify({ sourcepath: '/test/dist', cachetimeassets: 86_400 });

      const fsModule = await import('node:fs');
      vi.mocked(fsModule.existsSync).mockReturnValue(true);
      vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);
      vi.mocked(fsModule.statSync).mockReturnValue({ isDirectory: () => true } as fs.Stats);

      process.argv = ['node', 'script.js'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.cachetimeAssets).toBe(86_400);
    });

    it('should validate cachetimehtml type in RC file', async () => {
      const mockRcContent = JSON.stringify({ sourcepath: '/test/dist', cachetimehtml: 'notanumber' });

      const fsModule = await import('node:fs');
      vi.mocked(fsModule.existsSync).mockReturnValue(true);
      vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);

      process.argv = ['node', 'script.js'];

      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow('Invalid cachetimehtml in RC file');
    });

    it('should validate cachetimeassets type in RC file', async () => {
      const mockRcContent = JSON.stringify({ sourcepath: '/test/dist', cachetimeassets: 'notanumber' });

      const fsModule = await import('node:fs');
      vi.mocked(fsModule.existsSync).mockReturnValue(true);
      vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);

      process.argv = ['node', 'script.js'];

      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow('Invalid cachetimeassets in RC file');
    });

    it('should validate cachetimehtml is non-negative in RC file', async () => {
      const mockRcContent = JSON.stringify({ sourcepath: '/test/dist', cachetimehtml: -1 });

      const fsModule = await import('node:fs');
      vi.mocked(fsModule.existsSync).mockReturnValue(true);
      vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);

      process.argv = ['node', 'script.js'];

      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow('Invalid cachetimehtml in RC file');
    });

    it('should validate cachetimeassets is non-negative in RC file', async () => {
      const mockRcContent = JSON.stringify({ sourcepath: '/test/dist', cachetimeassets: -1 });

      const fsModule = await import('node:fs');
      vi.mocked(fsModule.existsSync).mockReturnValue(true);
      vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);

      process.argv = ['node', 'script.js'];

      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow('Invalid cachetimeassets in RC file');
    });

    it('should allow CLI --cachetimehtml to override RC cachetimehtml', async () => {
      const mockRcContent = JSON.stringify({ sourcepath: '/test/dist', cachetimehtml: 1800 });

      const fsModule = await import('node:fs');
      vi.mocked(fsModule.existsSync).mockReturnValue(true);
      vi.mocked(fsModule.readFileSync).mockReturnValue(mockRcContent);
      vi.mocked(fsModule.statSync).mockReturnValue({ isDirectory: () => true } as fs.Stats);

      process.argv = ['node', 'script.js', '--cachetimehtml=3600'];

      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine.cachetimeHtml).toBe(3600);
    });
  });

  describe('boolean CLI flags', () => {
    // No RC file: these cases are about the CLI parser alone
    beforeEach(async () => {
      vi.resetModules();
      const fsModule = await import('node:fs');
      vi.mocked(fsModule.existsSync).mockReturnValue(false);
    });

    it('should set dryRun with --dryrun', async () => {
      process.argv = ['node', 'script.js', '-s', '/test/dist', '--dryrun'];
      const { parseArguments } = await import('../../src/commandLine');
      expect(parseArguments().dryRun).toBe(true);
    });

    it('should set analyze with --analyze', async () => {
      process.argv = ['node', 'script.js', '-s', '/test/dist', '--analyze'];
      const { parseArguments } = await import('../../src/commandLine');
      expect(parseArguments().analyze).toBe(true);
    });

    it('should set spa with --spa', async () => {
      process.argv = ['node', 'script.js', '-s', '/test/dist', '--spa'];
      const { parseArguments } = await import('../../src/commandLine');
      expect(parseArguments().spa).toBe(true);
    });

    it('should set manifest with --manifest', async () => {
      process.argv = ['node', 'script.js', '-s', '/test/dist', '--manifest'];
      const { parseArguments } = await import('../../src/commandLine');
      expect(parseArguments().manifest).toBe(true);
    });

    it('should reject --dryrun together with --analyze', async () => {
      process.argv = ['node', 'script.js', '-s', '/test/dist', '--dryrun', '--analyze'];
      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow('--analyze and --dryrun are mutually exclusive');
    });
  });

  describe('argv edge cases', () => {
    beforeEach(async () => {
      vi.resetModules();
      const fsModule = await import('node:fs');
      vi.mocked(fsModule.existsSync).mockReturnValue(false);
    });

    it('should skip empty-string arguments', async () => {
      process.argv = ['node', 'script.js', '', '-s', '/test/dist', ''];
      const { parseArguments } = await import('../../src/commandLine');
      expect(parseArguments().sourcepath).toBe('/test/dist');
    });

    it('should reject a short flag with no following value', async () => {
      process.argv = ['node', 'script.js', '-e'];
      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow('Missing value for flag: -e');
    });

    it('should reject a negative --cachetime', async () => {
      process.argv = ['node', 'script.js', '-s', '/test/dist', '--cachetime=-5'];
      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow('must be non-negative');
    });

    it('should reject a version with characters outside [word . - +]', async () => {
      process.argv = ['node', 'script.js', '-s', '/test/dist', '--version=1.0@beta'];
      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow('version must only contain word characters');
    });
  });

  describe('validators', () => {
    beforeEach(async () => {
      vi.resetModules();
      const fsModule = await import('node:fs');
      vi.mocked(fsModule.existsSync).mockReturnValue(false);
    });

    it('should reject an identifier starting with a digit', async () => {
      const { validateCppIdentifier } = await import('../../src/commandLine');
      expect(() => validateCppIdentifier('1app', 'espmethod')).toThrow('must be a valid C++ identifier');
    });

    it('should accept an empty basePath as "no base path"', async () => {
      const { validateBasePath } = await import('../../src/commandLine');
      expect(validateBasePath('')).toBe('');
    });
  });

  describe('loadRcFileConfig', () => {
    beforeEach(() => {
      vi.resetModules();
    });

    it('should return an empty config when no RC file exists', async () => {
      const fsModule = await import('node:fs');
      vi.mocked(fsModule.existsSync).mockReturnValue(false);

      const { loadRcFileConfig } = await import('../../src/commandLine');
      expect(loadRcFileConfig()).toEqual({});
    });

    it('should return the parsed RC file when one is found', async () => {
      const fsModule = await import('node:fs');
      vi.mocked(fsModule.existsSync).mockReturnValue(true);
      vi.mocked(fsModule.readFileSync).mockReturnValue(
        JSON.stringify({ engine: 'async', sourcepath: './dist', outputfile: 'out.h' })
      );

      const { loadRcFileConfig } = await import('../../src/commandLine');
      expect(loadRcFileConfig()).toMatchObject({ engine: 'async', sourcepath: './dist', outputfile: 'out.h' });
    });

    it('should load an explicitly given config path', async () => {
      const fsModule = await import('node:fs');
      vi.mocked(fsModule.existsSync).mockReturnValue(true);
      vi.mocked(fsModule.readFileSync).mockReturnValue(JSON.stringify({ engine: 'espidf' }));

      const { loadRcFileConfig } = await import('../../src/commandLine');
      expect(loadRcFileConfig('/custom/rc.json').engine).toBe('espidf');
      expect(vi.mocked(fsModule.readFileSync)).toHaveBeenCalledWith('/custom/rc.json', 'utf8');
    });

    it('should throw when an explicitly given config path does not exist', async () => {
      const fsModule = await import('node:fs');
      vi.mocked(fsModule.existsSync).mockReturnValue(false);

      const { loadRcFileConfig } = await import('../../src/commandLine');
      expect(() => loadRcFileConfig('/missing/rc.json')).toThrow('Config file not found: /missing/rc.json');
    });
  });

  describe('RC file merge', () => {
    beforeEach(() => {
      vi.resetModules();
    });

    it('should apply every RC key to the result, accepting booleans as strings', async () => {
      const rc = {
        engine: 'async',
        sourcepath: '/rc/dist',
        outputfile: 'out.h',
        etag: 'always',
        gzip: 'compiler',
        cachetime: 60,
        cachetimehtml: 10,
        cachetimeassets: 20,
        created: 'true',
        version: '1.2.3',
        espmethod: 'initFiles',
        define: 'MYDEF',
        basepath: '/ui',
        maxsize: 1000,
        maxgzipsize: 500,
        noindexcheck: 'true',
        dryrun: 'true',
        analyze: false,
        spa: 'true',
        manifest: 'true'
      };

      const fsModule = await import('node:fs');
      vi.mocked(fsModule.existsSync).mockReturnValue(true);
      vi.mocked(fsModule.readFileSync).mockReturnValue(JSON.stringify(rc));

      process.argv = ['node', 'script.js'];
      const { parseArguments } = await import('../../src/commandLine');
      const commandLine = parseArguments();

      expect(commandLine).toMatchObject({
        engine: 'async',
        sourcepath: '/rc/dist',
        outputfile: 'out.h',
        etag: 'always',
        gzip: 'compiler',
        cachetime: 60,
        cachetimeHtml: 10,
        cachetimeAssets: 20,
        created: true,
        version: '1.2.3',
        espmethod: 'initFiles',
        define: 'MYDEF',
        basePath: '/ui',
        maxSize: 1000,
        maxGzipSize: 500,
        noIndexCheck: true,
        dryRun: true,
        analyze: false,
        spa: true,
        manifest: true
      });
    });
  });

  describe('RC file validation errors', () => {
    beforeEach(() => {
      vi.resetModules();
      process.argv = ['node', 'script.js'];
    });

    it('should reject an RC file that is not a JSON object', async () => {
      const parseArguments = await parseWithRc('"just a string"');
      expect(() => parseArguments()).toThrow('must contain a JSON object');
    });

    it('should reject an invalid gzip tri-state', async () => {
      const parseArguments = await parseWithRc(JSON.stringify({ sourcepath: '/d', gzip: 'maybe' }));
      expect(() => parseArguments()).toThrow('Invalid gzip: maybe');
    });

    it('should reject a negative cachetime', async () => {
      const parseArguments = await parseWithRc(JSON.stringify({ sourcepath: '/d', cachetime: -1 }));
      expect(() => parseArguments()).toThrow('Invalid cachetime in RC file');
    });

    it('should reject a non-string exclude pattern', async () => {
      const parseArguments = await parseWithRc(JSON.stringify({ sourcepath: '/d', exclude: ['ok', 42] }));
      expect(() => parseArguments()).toThrow('All exclude patterns must be strings');
    });

    it('should reject a non-string exclude pattern even when interpolation runs', async () => {
      // Interpolation happens before validation, so it must survive the bad value
      // long enough for validateRcConfig to produce the real error
      const fsModule = await import('node:fs');
      vi.mocked(fsModule.existsSync).mockReturnValue(true);
      vi.mocked(fsModule.readFileSync).mockImplementation((p) => {
        return p.toString().includes('package.json')
          ? JSON.stringify({ name: 'myapp' })
          : JSON.stringify({ sourcepath: './$npm_package_name', exclude: ['ok', 42] });
      });

      const { parseArguments } = await import('../../src/commandLine');
      expect(() => parseArguments()).toThrow('All exclude patterns must be strings');
    });

    it('should reject an absolute outputfile', async () => {
      const parseArguments = await parseWithRc(JSON.stringify({ sourcepath: '/d', outputfile: '/abs/out.h' }));
      expect(() => parseArguments()).toThrow('must be a relative path');
    });

    for (const key of ['created', 'noindexcheck', 'dryrun', 'analyze', 'spa', 'manifest'])
      it(`should reject a non-boolean ${key}`, async () => {
        const parseArguments = await parseWithRc(JSON.stringify({ sourcepath: '/d', [key]: 'yes' }));
        expect(() => parseArguments()).toThrow(`Invalid ${key} in RC file: yes (must be boolean)`);
      });
  });

  describe('npm variable interpolation edge cases', () => {
    beforeEach(() => {
      vi.resetModules();
      process.argv = ['node', 'script.js', '--sourcepath=/test/dist'];
    });

    it('should return undefined when the variable path walks into a non-object', async () => {
      const fsModule = await import('node:fs');
      vi.mocked(fsModule.existsSync).mockReturnValue(false);

      const { getNpmPackageVariable } = await import('../../src/commandLine');
      // version is a string, so "major" cannot be looked up inside it
      expect(getNpmPackageVariable({ version: '1.2.3' }, '$npm_package_version_major')).toBeUndefined();
    });

    it('should list every affected field when package.json is missing', async () => {
      const fsModule = await import('node:fs');
      vi.mocked(fsModule.existsSync).mockReturnValue(false);

      const { interpolateNpmVariables } = await import('../../src/commandLine');
      expect(() =>
        interpolateNpmVariables(
          { sourcepath: './$npm_package_name/dist', outputfile: '$npm_package_name.h' },
          '/test/.svelteesp32rc.json'
        )
      ).toThrow(/Variables found in fields: sourcepath, outputfile/);
    });

    it('should interpolate sourcepath and espmethod', async () => {
      const fsModule = await import('node:fs');
      vi.mocked(fsModule.existsSync).mockReturnValue(true);
      vi.mocked(fsModule.readFileSync).mockImplementation((p) => {
        return p.toString().includes('package.json') ? JSON.stringify({ name: 'myapp' }) : '{}';
      });

      const { interpolateNpmVariables } = await import('../../src/commandLine');
      const result = interpolateNpmVariables(
        { sourcepath: './$npm_package_name/dist', espmethod: 'init_$npm_package_name' },
        '/test/.svelteesp32rc.json'
      );

      expect(result.sourcepath).toBe('./myapp/dist');
      expect(result.espmethod).toBe('init_myapp');
    });
  });

  describe('formatConfig', () => {
    it('should include analyze when set', async () => {
      const { formatConfig } = await import('../../src/commandLine');
      expect(formatConfig({ ...formatConfigDefaults, analyze: true })).toContain('analyze=true');
    });
  });

  describe('tool version, help and RC string types', () => {
    it.each([['--version'], ['-v']])('prints the tool version for a bare %s', async (flag) => {
      process.argv = ['node', 'script.js', flag];
      const fsModule = await import('node:fs');
      vi.mocked(fsModule.existsSync).mockReturnValue(false);
      vi.mocked(fsModule.readFileSync).mockReturnValue('{"version":"9.9.9"}');

      const { parseArguments } = await import('../../src/commandLine');
      parseArguments();

      expect(console.log).toHaveBeenCalledWith('9.9.9');
      expect(process.exit).toHaveBeenCalledWith(0);
    });

    it('shows help even when the RC file is broken', async () => {
      process.argv = ['node', 'script.js', '--help'];
      const parseArguments = await parseWithRc('{ not json');

      expect(() => parseArguments()).not.toThrow();
      expect(process.exit).toHaveBeenCalledWith(0);
    });

    it.each(['sourcepath', 'outputfile', 'basepath', 'espmethod', 'define'])(
      'rejects a non-string %s in the RC file',
      async (key) => {
        process.argv = ['node', 'script.js'];
        const parseArguments = await parseWithRc(JSON.stringify({ sourcepath: '/test/dist', [key]: 5 }));

        expect(() => parseArguments()).toThrow(`Invalid ${key} in RC file`);
      }
    );
  });
});
