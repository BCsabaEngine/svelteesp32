import * as fs from 'node:fs';
import type * as zlib from 'node:zlib';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as CppCodeModule from '../../src/cppCode';
import type { ExtensionGroup, getCppCode } from '../../src/cppCode';
import type { getFiles } from '../../src/file';
import type * as IndexModule from '../../src/index';

// Mock modules before importing index
vi.mock('node:fs', () => ({
  existsSync: vi.fn(() => true),
  statSync: vi.fn(() => ({ isDirectory: () => true })),
  mkdirSync: vi.fn(),
  readFileSync: vi.fn(),
  writeFileSync: vi.fn()
}));

vi.mock('node:zlib', () => ({
  gzipSync: vi.fn(() => Buffer.from('gzipped'))
}));

vi.mock('../../src/file', () => ({
  getFiles: vi.fn(() => new Map([['index.html', { content: Buffer.from('<html></html>'), hash: 'mock-sha256-hash' }]]))
}));

vi.mock('../../src/cppCode', async (importOriginal) => ({
  ...(await importOriginal<typeof CppCodeModule>()),
  getCppCode: vi.fn(() => 'mock-cpp-code')
}));

// parseArguments() reads commandLineState.current at call time rather than closing over a config,
// so setCommandLine()/mockCommandLine() take effect no matter which module instance main() is bound
// to. Re-registering the mock with vi.doMock() instead only wins if vi.resetModules() happens to
// rebind src/index to the newest factory, which depends on the state left by preceding tests.
const commandLineState = vi.hoisted(() => {
  const defaults: Record<string, unknown> = {
    engine: 'psychic',
    sourcepath: '/test/dist',
    outputfile: '/test/output.h',
    etag: 'true',
    gzip: 'true',
    exclude: [],
    noindexcheck: false,
    espmethod: 'initSvelteStaticFiles'
  };
  return { defaults, current: { ...defaults } };
});

vi.mock('../../src/commandLine', () => ({
  parseArguments: vi.fn(() => commandLineState.current)
}));

// Every test starts from the default config; opt in to a different one with setCommandLine()
beforeEach(() => {
  commandLineState.current = { ...commandLineState.defaults };
});

describe('index.ts helper functions', () => {
  describe('shouldUseGzip', () => {
    it('should return true for files >1024 bytes with >15% reduction', async () => {
      vi.resetModules();
      const { shouldUseGzip } = await import('../../src/index');
      expect(shouldUseGzip(2048, 1024)).toBe(true);
    });

    it('should return false for files <=1024 bytes', async () => {
      vi.resetModules();
      const { shouldUseGzip } = await import('../../src/index');
      expect(shouldUseGzip(1024, 512)).toBe(false);
    });

    it('should return false when compression <15% reduction (>=85% of original)', async () => {
      vi.resetModules();
      const { shouldUseGzip } = await import('../../src/index');
      // 2048 * 0.85 = 1740.8, so 1741 bytes is 85.01% - should not use gzip
      expect(shouldUseGzip(2048, 1741)).toBe(false);
    });

    it('should return true at exact threshold boundary (1024 bytes + 84.9% ratio)', async () => {
      vi.resetModules();
      const { shouldUseGzip } = await import('../../src/index');
      // 1025 * 0.85 = 871.25, so 871 bytes is 84.98% - should use gzip
      expect(shouldUseGzip(1025, 871)).toBe(true);
    });

    it('should return false for exact threshold (1024 bytes)', async () => {
      vi.resetModules();
      const { shouldUseGzip } = await import('../../src/index');
      expect(shouldUseGzip(1024, 800)).toBe(false);
    });

    it('should handle zero-size files', async () => {
      vi.resetModules();
      const { shouldUseGzip } = await import('../../src/index');
      expect(shouldUseGzip(0, 0)).toBe(false);
    });
  });

  describe('calculateCompressionRatio', () => {
    it('should calculate correct percentage', async () => {
      vi.resetModules();
      const { calculateCompressionRatio } = await import('../../src/index');
      expect(calculateCompressionRatio(2048, 1024)).toBe(50);
    });

    it('should handle equal sizes (100%)', async () => {
      vi.resetModules();
      const { calculateCompressionRatio } = await import('../../src/index');
      expect(calculateCompressionRatio(1024, 1024)).toBe(100);
    });

    it('should handle near-perfect compression', async () => {
      vi.resetModules();
      const { calculateCompressionRatio } = await import('../../src/index');
      expect(calculateCompressionRatio(10_000, 100)).toBe(1);
    });

    it('should round to nearest integer', async () => {
      vi.resetModules();
      const { calculateCompressionRatio } = await import('../../src/index');
      // 683/1024 = 0.6669... = 67%
      expect(calculateCompressionRatio(1024, 683)).toBe(67);
    });
  });

  describe('formatCompressionLog', () => {
    it('should format green log when gzip used', async () => {
      vi.resetModules();
      const { formatCompressionLog } = await import('../../src/index');
      const result = formatCompressionLog('test.js', '  ', 2048, 1024, true);
      expect(result).toContain('✓ gzip used');
      expect(result).toContain('(2048 -> 1024 = 50%)');
    });

    it('should format yellow log with "too small" for <=1024 bytes', async () => {
      vi.resetModules();
      const { formatCompressionLog } = await import('../../src/index');
      const result = formatCompressionLog('small.txt', '', 512, 400, false);
      expect(result).toContain('x gzip unused');
      expect(result).toContain('(too small)');
      expect(result).toContain('(512 -> 400 = 78%)');
    });

    it('should format yellow log without "too small" for >1024 bytes with poor compression', async () => {
      vi.resetModules();
      const { formatCompressionLog } = await import('../../src/index');
      const result = formatCompressionLog('large.txt', '', 2048, 1900, false);
      expect(result).toContain('x gzip unused');
      expect(result).not.toContain('(too small)');
      expect(result).toContain('(2048 -> 1900 = 93%)');
    });
  });

  describe('formatSize', () => {
    it('should show bytes for sizes < 1024', async () => {
      vi.resetModules();
      const { formatSize } = await import('../../src/index');
      expect(formatSize(100)).toBe('100B');
      expect(formatSize(0)).toBe('0B');
      expect(formatSize(1023)).toBe('1023B');
    });

    it('should show kB for sizes >= 1024', async () => {
      vi.resetModules();
      const { formatSize } = await import('../../src/index');
      expect(formatSize(1024)).toBe('1kB');
      expect(formatSize(2048)).toBe('2kB');
      expect(formatSize(10_240)).toBe('10kB');
    });
  });

  describe('createSourceEntry', () => {
    it('should create correct CppCodeSource structure with all fields', async () => {
      vi.resetModules();
      const { createSourceEntry } = await import('../../src/index');
      const content = Buffer.from('<html></html>');
      const contentGzip = Buffer.from('gzipped');

      const result = createSourceEntry('index.html', 'index_html', content, contentGzip, 'text/html', 'abc123', true);

      expect(result).toEqual({
        filename: 'index.html',
        dataname: 'index_html',
        datanameUpperCase: 'INDEX_HTML',
        content,
        contentGzip,
        isGzip: true,
        mime: 'text/html',
        sha256: 'abc123'
      });
    });

    it('should use original content when isGzip is false', async () => {
      vi.resetModules();
      const { createSourceEntry } = await import('../../src/index');
      const content = Buffer.from('<html></html>');
      const contentGzip = Buffer.from('gzipped');

      const result = createSourceEntry('index.html', 'index_html', content, contentGzip, 'text/html', 'abc123', false);

      expect(result.contentGzip).toBe(content);
      expect(result.isGzip).toBe(false);
    });
  });

  describe('updateExtensionGroup', () => {
    it('should add new extension and increment existing', async () => {
      vi.resetModules();
      const { updateExtensionGroup } = await import('../../src/index');

      const groups: { extension: string; count: number }[] = [];
      updateExtensionGroup(groups, 'HTML');
      expect(groups).toEqual([{ extension: 'HTML', count: 1 }]);

      updateExtensionGroup(groups, 'HTML');
      expect(groups).toEqual([{ extension: 'HTML', count: 2 }]);

      updateExtensionGroup(groups, 'CSS');
      expect(groups).toEqual([
        { extension: 'HTML', count: 2 },
        { extension: 'CSS', count: 1 }
      ]);
    });
  });
});

const makeFileData = (content: string, hash = 'mock-sha256-hash') => ({
  content: Buffer.from(content),
  hash
});

const baseCommandLine = {
  engine: 'psychic',
  sourcepath: '/test/dist',
  outputfile: '/test/output.h',
  configSource: 'cli',
  etag: 'never',
  gzip: 'always',
  basePath: '',
  spa: false,
  exclude: [],
  noindexcheck: false,
  espmethod: 'initSvelteStaticFiles'
};

// Full config, used as-is
const setCommandLine = (config: Record<string, unknown>): void => {
  commandLineState.current = config;
};

// baseCommandLine plus the given overrides
const mockCommandLine = (overrides: Record<string, unknown> = {}): void => {
  setCommandLine({ ...baseCommandLine, ...overrides });
};

const loggedLines = (spy: typeof console.log): string[] =>
  vi
    .mocked(spy)
    .mock.calls.map((call) => call[0])
    .filter((line): line is string => typeof line === 'string');

const MANIFEST_PATH = '/test/output.manifest.json';

// The manifest is a sibling of the header, so both go through writeFileSync
const writtenManifest = (): { path: string; body: string } | undefined => {
  const call = vi.mocked(fs.writeFileSync).mock.calls.find((c) => String(c[0]).endsWith('.manifest.json'));
  return call ? { path: String(call[0]), body: String(call[1]) } : undefined;
};

const withoutPreviousManifest = (): void => {
  vi.mocked(fs.existsSync).mockImplementation((p) => !String(p).endsWith('.manifest.json'));
};

describe('formatDryRunRoutes', () => {
  let createSourceEntry: typeof IndexModule.createSourceEntry;
  let formatDryRunRoutes: typeof IndexModule.formatDryRunRoutes;

  beforeEach(async () => {
    vi.resetModules();
    const module_ = await import('../../src/index');
    createSourceEntry = module_.createSourceEntry;
    formatDryRunRoutes = module_.formatDryRunRoutes;
  });

  it('should return "(no files)" for empty sources', () => {
    expect(formatDryRunRoutes([], 'psychic', '', false)).toBe('  (no files)');
  });

  it('should show "/" as default route when no basePath', () => {
    const source = createSourceEntry(
      'index.html',
      'index_html',
      Buffer.alloc(500),
      Buffer.alloc(300),
      'text/html',
      'h',
      false
    );
    const result = formatDryRunRoutes([source], 'psychic', '', false);
    expect(result).toContain('GET /  ');
    expect(result).toContain('[default]');
  });

  it('should show basePath as default route when basePath is set', () => {
    const source = createSourceEntry(
      'index.html',
      'index_html',
      Buffer.alloc(500),
      Buffer.alloc(300),
      'text/html',
      'h',
      false
    );
    const result = formatDryRunRoutes([source], 'psychic', '/ui', false);
    expect(result).toContain('GET /ui ');
    expect(result).toContain('[default]');
    expect(result).toContain('GET /ui/index.html');
  });

  it('should add [no gzip] tag when isGzip is false', () => {
    const source = createSourceEntry(
      'app.css',
      'app_css',
      Buffer.alloc(500),
      Buffer.alloc(480),
      'text/css',
      'h',
      false
    );
    const result = formatDryRunRoutes([source], 'psychic', '', false);
    expect(result).toContain('[no gzip]');
  });

  it('should show arrow in size cell when isGzip is true', () => {
    const source = createSourceEntry(
      'index.html',
      'index_html',
      Buffer.alloc(2048),
      Buffer.alloc(800),
      'text/html',
      'h',
      true
    );
    const result = formatDryRunRoutes([source], 'psychic', '', false);
    expect(result).toContain('→');
    expect(result).not.toContain('[no gzip]');
  });

  it('should show no arrow in size cell when isGzip is false', () => {
    const source = createSourceEntry(
      'app.css',
      'app_css',
      Buffer.alloc(500),
      Buffer.alloc(480),
      'text/css',
      'h',
      false
    );
    const result = formatDryRunRoutes([source], 'psychic', '', false);
    expect(result).not.toContain('→');
  });

  it('should show SPA catch-all with basePath for psychic engine', () => {
    const source = createSourceEntry(
      'index.html',
      'index_html',
      Buffer.alloc(500),
      Buffer.alloc(300),
      'text/html',
      'h',
      false
    );
    const result = formatDryRunRoutes([source], 'psychic', '/ui', true);
    expect(result).toContain('GET /ui/*');
    expect(result).toContain('[SPA catch-all → index.html]');
  });

  it('should show "(SPA catch-all)" for psychic engine without basePath', () => {
    const source = createSourceEntry(
      'index.html',
      'index_html',
      Buffer.alloc(500),
      Buffer.alloc(300),
      'text/html',
      'h',
      false
    );
    const result = formatDryRunRoutes([source], 'psychic', '', true);
    expect(result).toContain('(SPA catch-all)');
    expect(result).toContain('[SPA catch-all → index.html]');
  });

  it('should show "(SPA catch-all)" for async engine even with basePath', () => {
    const source = createSourceEntry(
      'index.html',
      'index_html',
      Buffer.alloc(500),
      Buffer.alloc(300),
      'text/html',
      'h',
      false
    );
    const result = formatDryRunRoutes([source], 'async', '/ui', true);
    expect(result).toContain('(SPA catch-all)');
    expect(result).not.toContain('/ui/*');
  });

  it('should show "(SPA catch-all)" for webserver engine even with basePath', () => {
    const source = createSourceEntry(
      'index.html',
      'index_html',
      Buffer.alloc(500),
      Buffer.alloc(300),
      'text/html',
      'h',
      false
    );
    const result = formatDryRunRoutes([source], 'webserver', '/ui', true);
    expect(result).toContain('(SPA catch-all)');
    expect(result).not.toContain('/ui/*');
  });

  it('should show "(SPA catch-all)" for espidf engine even with basePath', () => {
    const source = createSourceEntry(
      'index.html',
      'index_html',
      Buffer.alloc(500),
      Buffer.alloc(300),
      'text/html',
      'h',
      false
    );
    const result = formatDryRunRoutes([source], 'espidf', '/ui', true);
    expect(result).toContain('(SPA catch-all)');
    expect(result).not.toContain('/ui/*');
  });

  it('should not add SPA row when spa is false', () => {
    const source = createSourceEntry(
      'index.html',
      'index_html',
      Buffer.alloc(500),
      Buffer.alloc(300),
      'text/html',
      'h',
      false
    );
    const result = formatDryRunRoutes([source], 'psychic', '/ui', false);
    expect(result).not.toContain('[SPA catch-all');
  });

  it('should not add SPA or default rows when no index.html/htm in sources', () => {
    const source = createSourceEntry(
      'app.js',
      'app_js',
      Buffer.alloc(2048),
      Buffer.alloc(800),
      'application/javascript',
      'h',
      true
    );
    const result = formatDryRunRoutes([source], 'psychic', '/ui', true);
    expect(result).not.toContain('[default]');
    expect(result).not.toContain('[SPA catch-all');
  });
});

describe('formatSizePrecise', () => {
  let formatSizePrecise: typeof IndexModule.formatSizePrecise;

  beforeEach(async () => {
    const module_ = await import('../../src/index');
    formatSizePrecise = module_.formatSizePrecise;
  });

  it('should return bytes for values under 1024', () => {
    expect(formatSizePrecise(512)).toBe('512B');
  });

  it('should return one-decimal kB for values >= 1024', () => {
    expect(formatSizePrecise(1024)).toBe('1.0kB');
    expect(formatSizePrecise(1536)).toBe('1.5kB');
    expect(formatSizePrecise(10_240)).toBe('10.0kB');
  });
});

const makeAnalyzeSummary = (size: number, gzipsize: number) => ({ filecount: 1, size, gzipsize });

describe('formatAnalyzeTable', () => {
  let createSourceEntry: typeof IndexModule.createSourceEntry;
  let formatAnalyzeTable: typeof IndexModule.formatAnalyzeTable;

  beforeEach(async () => {
    const module_ = await import('../../src/index');
    createSourceEntry = module_.createSourceEntry;
    formatAnalyzeTable = module_.formatAnalyzeTable;
  });

  it('should include header and separator lines', () => {
    const source = createSourceEntry(
      'app.js',
      'app_js',
      Buffer.from('x'.repeat(2000)),
      Buffer.from('gz'),
      'application/javascript',
      'abc',
      true
    );
    const result = formatAnalyzeTable([source], makeAnalyzeSummary(2000, 2), undefined, undefined);
    expect(result).toContain('File');
    expect(result).toContain('Original');
    expect(result).toContain('Gzip');
    expect(result).toContain('Total');
  });

  it('should show [no gzip] tag when isGzip is false', () => {
    const source = createSourceEntry(
      'tiny.txt',
      'tiny_txt',
      Buffer.from('hi'),
      Buffer.from('gz'),
      'text/plain',
      'abc',
      false
    );
    const result = formatAnalyzeTable([source], makeAnalyzeSummary(2, 2), undefined, undefined);
    expect(result).toContain('[no gzip]');
  });

  it('should not show [no gzip] tag when isGzip is true', () => {
    const source = createSourceEntry(
      'app.js',
      'app_js',
      Buffer.from('x'.repeat(2000)),
      Buffer.from('gz'),
      'application/javascript',
      'abc',
      true
    );
    const result = formatAnalyzeTable([source], makeAnalyzeSummary(2000, 2), undefined, undefined);
    expect(result).not.toContain('[no gzip]');
  });

  it('should show PASS budget row when maxSize is within limit', () => {
    const source = createSourceEntry(
      'app.js',
      'app_js',
      Buffer.from('x'.repeat(100)),
      Buffer.from('gz'),
      'application/javascript',
      'abc',
      false
    );
    const result = formatAnalyzeTable([source], makeAnalyzeSummary(100, 100), 200, undefined);
    expect(result).toContain('Budget (maxsize)');
    expect(result).toContain('✓ PASS');
  });

  it('should show FAIL budget row when maxSize is exceeded', () => {
    const source = createSourceEntry(
      'app.js',
      'app_js',
      Buffer.from('x'.repeat(100)),
      Buffer.from('gz'),
      'application/javascript',
      'abc',
      false
    );
    const result = formatAnalyzeTable([source], makeAnalyzeSummary(100, 100), 50, undefined);
    expect(result).toContain('Budget (maxsize)');
    expect(result).toContain('✗ FAIL');
  });

  it('should show PASS gzip budget row when maxGzipSize is within limit', () => {
    const source = createSourceEntry(
      'app.js',
      'app_js',
      Buffer.from('x'.repeat(2000)),
      Buffer.from('gz'),
      'application/javascript',
      'abc',
      true
    );
    const result = formatAnalyzeTable([source], makeAnalyzeSummary(2000, 2), undefined, 100);
    expect(result).toContain('Budget (maxgzipsize)');
    expect(result).toContain('✓ PASS');
  });

  it('should show FAIL gzip budget row when maxGzipSize is exceeded', () => {
    const source = createSourceEntry(
      'app.js',
      'app_js',
      Buffer.from('x'.repeat(2000)),
      Buffer.from('gz'),
      'application/javascript',
      'abc',
      true
    );
    const result = formatAnalyzeTable([source], makeAnalyzeSummary(2000, 200), undefined, 100);
    expect(result).toContain('Budget (maxgzipsize)');
    expect(result).toContain('✗ FAIL');
  });

  it('should not include budget rows when no budgets are defined', () => {
    const source = createSourceEntry(
      'app.js',
      'app_js',
      Buffer.from('x'.repeat(100)),
      Buffer.from('gz'),
      'application/javascript',
      'abc',
      false
    );
    const result = formatAnalyzeTable([source], makeAnalyzeSummary(100, 100), undefined, undefined);
    expect(result).not.toContain('Budget');
  });
});

describe('index.ts main pipeline integration', () => {
  const originalArgv = process.argv;
  const originalExit = process.exit;
  const originalConsoleLog = console.log;
  const originalConsoleError = console.error;
  const originalConsoleWarn = console.warn;

  let mockGetFiles: ReturnType<typeof vi.mocked<typeof getFiles>>;
  let mockGetCppCode: ReturnType<typeof vi.mocked<typeof getCppCode>>;
  let mockMkdirSync: ReturnType<typeof vi.mocked<typeof fs.mkdirSync>>;
  let mockWriteFileSync: ReturnType<typeof vi.mocked<typeof fs.writeFileSync>>;
  let mockGzipSync: ReturnType<typeof vi.mocked<typeof zlib.gzipSync>>;

  beforeEach(async () => {
    vi.clearAllMocks();
    process.exit = vi.fn() as never;
    console.log = vi.fn();
    console.error = vi.fn();
    console.warn = vi.fn();

    // Get mock references
    const fileModule = await import('../../src/file');
    const cppCodeModule = await import('../../src/cppCode');
    const zlibModule = await import('node:zlib');

    mockGetFiles = vi.mocked(fileModule.getFiles);
    mockGetCppCode = vi.mocked(cppCodeModule.getCppCode);
    mockMkdirSync = vi.mocked(fs.mkdirSync);
    mockWriteFileSync = vi.mocked(fs.writeFileSync);
    mockGzipSync = vi.mocked(zlibModule.gzipSync);
  });

  afterEach(() => {
    process.argv = originalArgv;
    process.exit = originalExit;
    console.log = originalConsoleLog;
    console.error = originalConsoleError;
    console.warn = originalConsoleWarn;
    vi.resetModules();
  });

  describe('directory validation', () => {
    it('should exit with code 1 when source directory does not exist', async () => {
      vi.mocked(fs.existsSync).mockReturnValueOnce(false);

      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      expect(console.error).toHaveBeenCalled();
      const errorMessage = vi.mocked(console.error).mock.calls[0]?.[0];
      expect(errorMessage).toContain('[ERROR]');
      expect(errorMessage).toContain('Source directory not found');
      expect(process.exit).toHaveBeenCalledWith(1);
    });

    it('should exit with code 1 when source path is not a directory', async () => {
      vi.mocked(fs.statSync).mockReturnValueOnce({ isDirectory: () => false } as fs.Stats);

      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      expect(console.error).toHaveBeenCalled();
      const errorMessage = vi.mocked(console.error).mock.calls[0]?.[0];
      expect(errorMessage).toContain('[ERROR]');
      expect(errorMessage).toContain('not a directory');
      expect(process.exit).toHaveBeenCalledWith(1);
    });
  });

  describe('file processing pipeline', () => {
    it('should exit with code 1 when no files found', async () => {
      mockGetFiles.mockReturnValue(new Map());
      vi.resetModules();
      const { main } = await import('../../src/index');
      main();
      expect(process.exit).toHaveBeenCalledWith(1);
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining('is empty'));
    });

    it('should process single file correctly', async () => {
      mockGetFiles.mockReturnValue(new Map([['index.html', makeFileData('<html></html>')]]));
      mockGzipSync.mockReturnValue(Buffer.from('gzipped'));

      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      expect(mockGetCppCode).toHaveBeenCalled();
      expect(mockWriteFileSync).toHaveBeenCalledWith(expect.any(String), 'mock-cpp-code', {
        flush: true,
        encoding: 'utf8'
      });
    });

    it('should process multiple files correctly', async () => {
      mockGetFiles.mockReturnValue(
        new Map([
          ['index.html', makeFileData('<html></html>')],
          ['style.css', makeFileData('body {}')],
          ['script.js', makeFileData('console.log()')]
        ])
      );
      mockGzipSync.mockReturnValue(Buffer.from('gzipped'));

      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      expect(mockGetCppCode).toHaveBeenCalled();
      const sources = mockGetCppCode.mock.calls[0]?.[0] ?? [];
      expect(sources).toHaveLength(3);
    });

    it('should use pre-computed SHA256 hash from getFiles', async () => {
      mockGetFiles.mockReturnValue(new Map([['index.html', makeFileData('<html></html>', 'pre-computed-hash')]]));

      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      expect(mockGetCppCode).toHaveBeenCalled();
      const sources = mockGetCppCode.mock.calls[0]?.[0] ?? [];
      expect(sources[0]?.sha256).toBe('pre-computed-hash');
    });

    it('should apply gzip compression with level 9', async () => {
      const content = Buffer.from('<html></html>');
      mockGetFiles.mockReturnValue(new Map([['index.html', { content, hash: 'hash' }]]));

      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      expect(mockGzipSync).toHaveBeenCalledWith(content, { level: 9 });
    });

    it('should prepend underscore to dataname when filename starts with a digit', async () => {
      mockGetFiles.mockReturnValue(new Map([['1app.js', makeFileData('console.log()')]]));

      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      const sources = mockGetCppCode.mock.calls[0]?.[0] ?? [];
      expect(sources[0]?.dataname).toBe('_1app_js');
    });

    it('should not prepend underscore to dataname when filename starts with a letter', async () => {
      mockGetFiles.mockReturnValue(new Map([['app.js', makeFileData('console.log()')]]));

      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      const sources = mockGetCppCode.mock.calls[0]?.[0] ?? [];
      expect(sources[0]?.dataname).toBe('app_js');
    });
  });

  describe('identifier collisions', () => {
    it('should exit with code 1 when filenames differ only in punctuation', async () => {
      mockGetFiles.mockReturnValue(
        new Map([
          ['app-v1.js', makeFileData('a')],
          ['app_v1.js', makeFileData('b')]
        ])
      );

      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      expect(process.exit).toHaveBeenCalledWith(1);
      const errorMessage = vi.mocked(console.error).mock.calls[0]?.[0];
      expect(errorMessage).toContain('collide on the same C++ identifier');
      expect(errorMessage).toContain('app_v1_js');
      expect(errorMessage).toContain('app-v1.js');
      expect(errorMessage).toContain('app_v1.js');
      expect(mockGetCppCode).not.toHaveBeenCalled();
    });

    it('should exit with code 1 when a path separator collides with punctuation', async () => {
      mockGetFiles.mockReturnValue(
        new Map([
          ['assets/app.js', makeFileData('a')],
          ['assets-app.js', makeFileData('b')]
        ])
      );

      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      expect(process.exit).toHaveBeenCalledWith(1);
      const errorMessage = vi.mocked(console.error).mock.calls[0]?.[0];
      expect(errorMessage).toContain('assets_app_js');
      expect(errorMessage).toContain('assets/app.js');
      expect(errorMessage).toContain('assets-app.js');
    });

    it('should exit with code 1 when filenames differ only in letter case', async () => {
      mockGetFiles.mockReturnValue(
        new Map([
          ['App.js', makeFileData('a')],
          ['app.js', makeFileData('b')]
        ])
      );

      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      expect(process.exit).toHaveBeenCalledWith(1);
      const errorMessage = vi.mocked(console.error).mock.calls[0]?.[0];
      expect(errorMessage).toContain('collide on the same C++ identifier');
      expect(errorMessage).toContain('App.js');
      expect(errorMessage).toContain('app.js');
    });

    it('should report every colliding group', async () => {
      mockGetFiles.mockReturnValue(
        new Map([
          ['app-v1.js', makeFileData('a')],
          ['app_v1.js', makeFileData('b')],
          ['main.css', makeFileData('c')],
          ['main-css', makeFileData('d')]
        ])
      );

      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      const errorMessage = vi.mocked(console.error).mock.calls[0]?.[0];
      expect(errorMessage).toContain('app_v1_js');
      expect(errorMessage).toContain('main_css');
    });

    it('should not error when identifiers are unique', async () => {
      mockGetFiles.mockReturnValue(
        new Map([
          ['index.html', makeFileData('<html></html>')],
          ['app.js', makeFileData('a')],
          ['assets/app.css', makeFileData('b')]
        ])
      );

      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      expect(mockGetCppCode).toHaveBeenCalled();
      expect(console.error).not.toHaveBeenCalledWith(expect.stringContaining('collide on the same C++ identifier'));
    });
  });

  describe('file writing', () => {
    it('should create output directory if missing', async () => {
      mockGetFiles.mockReturnValue(new Map([['index.html', makeFileData('<html></html>')]]));

      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      expect(mockMkdirSync).toHaveBeenCalled();
      expect(mockMkdirSync.mock.calls[0]?.[1]).toEqual({ recursive: true });
    });

    it('should write C++ header file with correct encoding', async () => {
      mockGetFiles.mockReturnValue(new Map([['index.html', makeFileData('<html></html>')]]));

      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      expect(mockWriteFileSync).toHaveBeenCalledWith(expect.any(String), 'mock-cpp-code', {
        flush: true,
        encoding: 'utf8'
      });
    });
  });

  describe('console output', () => {
    it('should log "Collecting source files"', async () => {
      mockGetFiles.mockReturnValue(new Map([['index.html', makeFileData('<html></html>')]]));

      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      expect(console.log).toHaveBeenCalledWith('Collecting source files');
    });

    it('should log "Translation to header file"', async () => {
      mockGetFiles.mockReturnValue(new Map([['index.html', makeFileData('<html></html>')]]));

      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      expect(console.log).toHaveBeenCalledWith('Translation to header file');
    });

    it('should log summary statistics', async () => {
      mockGetFiles.mockReturnValue(new Map([['index.html', makeFileData('<html></html>')]]));

      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      expect(console.log).toHaveBeenCalledWith(expect.stringContaining('files'));
      expect(console.log).toHaveBeenCalledWith(expect.stringContaining('original size'));
    });

    it('should log output file path and size', async () => {
      mockGetFiles.mockReturnValue(new Map([['index.html', makeFileData('<html></html>')]]));

      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      expect(console.log).toHaveBeenCalledWith(expect.stringContaining('/test/output.h'));
    });
  });

  describe('extension grouping', () => {
    it('should extract and uppercase file extensions', async () => {
      mockGetFiles.mockReturnValue(
        new Map([
          ['index.html', makeFileData('<html></html>')],
          ['style.css', makeFileData('body {}')],
          ['script.js', makeFileData('console.log()')]
        ])
      );

      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      const filesByExtension = mockGetCppCode.mock.calls[0]?.[1] ?? [];
      expect(filesByExtension).toContainEqual({ extension: 'HTML', count: 1 });
      expect(filesByExtension).toContainEqual({ extension: 'CSS', count: 1 });
      expect(filesByExtension).toContainEqual({ extension: 'JS', count: 1 });
    });

    it('should sort extensions alphabetically', async () => {
      mockGetFiles.mockReturnValue(
        new Map([
          ['script.js', makeFileData('console.log()')],
          ['index.html', makeFileData('<html></html>')],
          ['style.css', makeFileData('body {}')]
        ])
      );

      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      const filesByExtension = mockGetCppCode.mock.calls[0]?.[1] ?? [];
      const extensions = filesByExtension.map((group: ExtensionGroup) => group.extension);
      expect(extensions).toEqual(['CSS', 'HTML', 'JS']);
    });
  });

  describe('dry-run mode', () => {
    beforeEach(() => {
      mockGetFiles.mockReturnValue(new Map([['index.html', makeFileData('<html></html>')]]));
      mockGzipSync.mockReturnValue(Buffer.from('gz'));
    });

    it('should not write file in dry-run mode', async () => {
      setCommandLine({
        engine: 'psychic',
        sourcepath: '/test/dist',
        outputfile: '/test/output.h',
        etag: 'true',
        gzip: 'true',
        basePath: '',
        spa: false,
        dryRun: true,
        exclude: [],
        noindexcheck: false,
        espmethod: 'initSvelteStaticFiles'
      });

      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      expect(mockWriteFileSync).not.toHaveBeenCalled();
    });

    it('should log header line with engine, etag, gzip, base, spa info', async () => {
      setCommandLine({
        engine: 'psychic',
        sourcepath: '/test/dist',
        outputfile: '/test/output.h',
        etag: 'true',
        gzip: 'compiler',
        basePath: '/ui',
        spa: true,
        dryRun: true,
        exclude: [],
        noindexcheck: false,
        espmethod: 'initSvelteStaticFiles'
      });

      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      const mockLog = vi.mocked(console.log);
      const allLogs = mockLog.mock.calls.map((call) => call[0]).filter((l): l is string => typeof l === 'string');
      const headerLine = allLogs.find((l) => l.includes('[DRY RUN] Engine:'));
      expect(headerLine).toBeDefined();
      expect(headerLine).toContain('Engine: psychic');
      expect(headerLine).toContain('ETag: true');
      expect(headerLine).toContain('Gzip: compiler');
      expect(headerLine).toContain('Base: /ui');
      expect(headerLine).toContain('SPA: yes');
    });

    it('should log "[DRY RUN] Routes:" line', async () => {
      setCommandLine({
        engine: 'psychic',
        sourcepath: '/test/dist',
        outputfile: '/test/output.h',
        etag: 'true',
        gzip: 'true',
        basePath: '',
        spa: false,
        dryRun: true,
        exclude: [],
        noindexcheck: false,
        espmethod: 'initSvelteStaticFiles'
      });

      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      expect(console.log).toHaveBeenCalledWith('[DRY RUN] Routes:');
    });

    it('should log route lines containing "GET /"', async () => {
      setCommandLine({
        engine: 'psychic',
        sourcepath: '/test/dist',
        outputfile: '/test/output.h',
        etag: 'true',
        gzip: 'true',
        basePath: '',
        spa: false,
        dryRun: true,
        exclude: [],
        noindexcheck: false,
        espmethod: 'initSvelteStaticFiles'
      });

      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      const mockLog = vi.mocked(console.log);
      const allLogs = mockLog.mock.calls.map((call) => call[0]).filter((l): l is string => typeof l === 'string');
      const hasRoutes = allLogs.some((l) => l.includes('GET /'));
      expect(hasRoutes).toBe(true);
    });

    it('should show "Base: (none)" when basePath is empty', async () => {
      setCommandLine({
        engine: 'async',
        sourcepath: '/test/dist',
        outputfile: '/test/output.h',
        etag: 'false',
        gzip: 'false',
        basePath: '',
        spa: false,
        dryRun: true,
        exclude: [],
        noindexcheck: false,
        espmethod: 'initSvelteStaticFiles'
      });

      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      const mockLog = vi.mocked(console.log);
      const allLogs = mockLog.mock.calls.map((call) => call[0]).filter((l): l is string => typeof l === 'string');
      const headerLine = allLogs.find((l) => l.includes('[DRY RUN] Engine:'));
      expect(headerLine).toContain('Base: (none)');
    });
  });

  describe('--spa warning', () => {
    it('should warn when --spa is set but no index.html or index.htm exists', async () => {
      mockGetFiles.mockReturnValue(new Map([['app.js', makeFileData('console.log()')]]));
      setCommandLine({
        engine: 'psychic',
        sourcepath: '/test/dist',
        outputfile: '/test/output.h',
        etag: 'true',
        gzip: 'true',
        basePath: '',
        spa: true,
        dryRun: false,
        exclude: [],
        noindexcheck: false,
        espmethod: 'initSvelteStaticFiles'
      });
      vi.resetModules();
      const { main } = await import('../../src/index');
      main();
      expect(console.warn).toHaveBeenCalledWith(
        expect.stringContaining('--spa is set but no index.html/index.htm found')
      );
    });

    it('should not warn when --spa is set and index.html exists', async () => {
      mockGetFiles.mockReturnValue(new Map([['index.html', makeFileData('<html></html>')]]));
      setCommandLine({
        engine: 'psychic',
        sourcepath: '/test/dist',
        outputfile: '/test/output.h',
        etag: 'true',
        gzip: 'true',
        basePath: '',
        spa: true,
        dryRun: false,
        exclude: [],
        noindexcheck: false,
        espmethod: 'initSvelteStaticFiles'
      });
      vi.resetModules();
      const { main } = await import('../../src/index');
      main();
      expect(console.warn).not.toHaveBeenCalled();
    });

    it('should not warn when --spa is set and index.htm exists', async () => {
      mockGetFiles.mockReturnValue(new Map([['index.htm', makeFileData('<html></html>')]]));
      setCommandLine({
        engine: 'psychic',
        sourcepath: '/test/dist',
        outputfile: '/test/output.h',
        etag: 'true',
        gzip: 'true',
        basePath: '',
        spa: true,
        dryRun: false,
        exclude: [],
        noindexcheck: false,
        espmethod: 'initSvelteStaticFiles'
      });
      vi.resetModules();
      const { main } = await import('../../src/index');
      main();
      expect(console.warn).not.toHaveBeenCalled();
    });

    it('should not warn when --spa is false even if no index.html exists', async () => {
      mockGetFiles.mockReturnValue(new Map([['app.js', makeFileData('console.log()')]]));
      setCommandLine({
        engine: 'psychic',
        sourcepath: '/test/dist',
        outputfile: '/test/output.h',
        etag: 'true',
        gzip: 'true',
        basePath: '',
        spa: false,
        dryRun: false,
        exclude: [],
        noindexcheck: false,
        espmethod: 'initSvelteStaticFiles'
      });
      vi.resetModules();
      const { main } = await import('../../src/index');
      main();
      expect(console.warn).not.toHaveBeenCalled();
    });
  });

  describe('size budget enforcement', () => {
    it('should exit with code 1 when total uncompressed size exceeds maxSize', async () => {
      mockGetFiles.mockReturnValue(new Map([['app.js', makeFileData('x'.repeat(100))]]));
      setCommandLine({
        engine: 'psychic',
        sourcepath: '/test/dist',
        outputfile: '/test/output.h',
        etag: 'true',
        gzip: 'true',
        basePath: '',
        spa: false,
        dryRun: false,
        exclude: [],
        noindexcheck: false,
        espmethod: 'initSvelteStaticFiles',
        maxSize: 50
      });
      vi.resetModules();
      const { main } = await import('../../src/index');
      main();
      expect(process.exit).toHaveBeenCalledWith(1);
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Uncompressed size budget exceeded'));
    });

    it('should not exit when total uncompressed size is within maxSize', async () => {
      mockGetFiles.mockReturnValue(new Map([['app.js', makeFileData('x'.repeat(100))]]));
      setCommandLine({
        engine: 'psychic',
        sourcepath: '/test/dist',
        outputfile: '/test/output.h',
        etag: 'true',
        gzip: 'true',
        basePath: '',
        spa: false,
        dryRun: false,
        exclude: [],
        noindexcheck: false,
        espmethod: 'initSvelteStaticFiles',
        maxSize: 200
      });
      vi.resetModules();
      const { main } = await import('../../src/index');
      main();
      expect(process.exit).not.toHaveBeenCalledWith(1);
      expect(console.error).not.toHaveBeenCalledWith(expect.stringContaining('Uncompressed size budget exceeded'));
    });

    it('should not exit when total uncompressed size exactly equals maxSize (boundary: > not >=)', async () => {
      mockGetFiles.mockReturnValue(new Map([['app.js', makeFileData('x'.repeat(100))]]));
      setCommandLine({
        engine: 'psychic',
        sourcepath: '/test/dist',
        outputfile: '/test/output.h',
        etag: 'true',
        gzip: 'true',
        basePath: '',
        spa: false,
        dryRun: false,
        exclude: [],
        noindexcheck: false,
        espmethod: 'initSvelteStaticFiles',
        maxSize: 100
      });
      vi.resetModules();
      const { main } = await import('../../src/index');
      main();
      expect(process.exit).not.toHaveBeenCalledWith(1);
    });

    it('should exit with code 1 when total gzip size exceeds maxGzipSize', async () => {
      mockGetFiles.mockReturnValue(new Map([['app.js', makeFileData('x'.repeat(100))]]));
      setCommandLine({
        engine: 'psychic',
        sourcepath: '/test/dist',
        outputfile: '/test/output.h',
        etag: 'true',
        gzip: 'true',
        basePath: '',
        spa: false,
        dryRun: false,
        exclude: [],
        noindexcheck: false,
        espmethod: 'initSvelteStaticFiles',
        maxGzipSize: 50
      });
      vi.resetModules();
      const { main } = await import('../../src/index');
      main();
      expect(process.exit).toHaveBeenCalledWith(1);
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Gzip size budget exceeded'));
    });

    it('should not exit when total gzip size is within maxGzipSize', async () => {
      mockGetFiles.mockReturnValue(new Map([['app.js', makeFileData('x'.repeat(100))]]));
      setCommandLine({
        engine: 'psychic',
        sourcepath: '/test/dist',
        outputfile: '/test/output.h',
        etag: 'true',
        gzip: 'true',
        basePath: '',
        spa: false,
        dryRun: false,
        exclude: [],
        noindexcheck: false,
        espmethod: 'initSvelteStaticFiles',
        maxGzipSize: 200
      });
      vi.resetModules();
      const { main } = await import('../../src/index');
      main();
      expect(process.exit).not.toHaveBeenCalledWith(1);
      expect(console.error).not.toHaveBeenCalledWith(expect.stringContaining('Gzip size budget exceeded'));
    });

    it('should exit with code 1 when maxSize is exceeded (first budget check wins)', async () => {
      mockGetFiles.mockReturnValue(new Map([['app.js', makeFileData('x'.repeat(100))]]));
      setCommandLine({
        engine: 'psychic',
        sourcepath: '/test/dist',
        outputfile: '/test/output.h',
        etag: 'true',
        gzip: 'true',
        basePath: '',
        spa: false,
        dryRun: false,
        exclude: [],
        noindexcheck: false,
        espmethod: 'initSvelteStaticFiles',
        maxSize: 50,
        maxGzipSize: 50
      });
      vi.resetModules();
      const { main } = await import('../../src/index');
      main();
      expect(process.exit).toHaveBeenCalledWith(1);
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Uncompressed size budget exceeded'));
      expect(process.exit).toHaveBeenCalledTimes(1);
    });

    it('should not check size budget when maxSize is undefined', async () => {
      mockGetFiles.mockReturnValue(new Map([['app.js', makeFileData('x'.repeat(10_000))]]));
      setCommandLine({
        engine: 'psychic',
        sourcepath: '/test/dist',
        outputfile: '/test/output.h',
        etag: 'true',
        gzip: 'true',
        basePath: '',
        spa: false,
        dryRun: false,
        exclude: [],
        noindexcheck: false,
        espmethod: 'initSvelteStaticFiles'
      });
      vi.resetModules();
      const { main } = await import('../../src/index');
      main();
      expect(process.exit).not.toHaveBeenCalledWith(1);
      expect(console.error).not.toHaveBeenCalledWith(expect.stringContaining('size budget exceeded'));
    });
  });

  describe('analyze mode', () => {
    beforeEach(() => {
      mockGetFiles.mockReturnValue(new Map([['index.html', makeFileData('<html></html>')]]));
      mockGzipSync.mockReturnValue(Buffer.from('gz'));
    });

    it('should not write file in analyze mode', async () => {
      setCommandLine({
        engine: 'psychic',
        sourcepath: '/test/dist',
        outputfile: '/test/output.h',
        etag: 'true',
        gzip: 'true',
        basePath: '',
        spa: false,
        analyze: true,
        exclude: [],
        noindexcheck: false,
        espmethod: 'initSvelteStaticFiles'
      });
      vi.resetModules();
      const { main } = await import('../../src/index');
      main();
      expect(mockWriteFileSync).not.toHaveBeenCalled();
    });

    it('should not call process.exit(1) when no budget defined', async () => {
      setCommandLine({
        engine: 'psychic',
        sourcepath: '/test/dist',
        outputfile: '/test/output.h',
        etag: 'true',
        gzip: 'true',
        basePath: '',
        spa: false,
        analyze: true,
        exclude: [],
        noindexcheck: false,
        espmethod: 'initSvelteStaticFiles'
      });
      vi.resetModules();
      const { main } = await import('../../src/index');
      main();
      expect(process.exit).not.toHaveBeenCalledWith(1);
    });

    it('should not call process.exit(1) when within budget', async () => {
      setCommandLine({
        engine: 'psychic',
        sourcepath: '/test/dist',
        outputfile: '/test/output.h',
        etag: 'true',
        gzip: 'true',
        basePath: '',
        spa: false,
        analyze: true,
        maxSize: 100_000,
        maxGzipSize: 100_000,
        exclude: [],
        noindexcheck: false,
        espmethod: 'initSvelteStaticFiles'
      });
      vi.resetModules();
      const { main } = await import('../../src/index');
      main();
      expect(process.exit).not.toHaveBeenCalledWith(1);
    });

    it('should exit 1 when maxSize exceeded', async () => {
      setCommandLine({
        engine: 'psychic',
        sourcepath: '/test/dist',
        outputfile: '/test/output.h',
        etag: 'true',
        gzip: 'true',
        basePath: '',
        spa: false,
        analyze: true,
        maxSize: 1,
        exclude: [],
        noindexcheck: false,
        espmethod: 'initSvelteStaticFiles'
      });
      vi.resetModules();
      const { main } = await import('../../src/index');
      main();
      expect(process.exit).toHaveBeenCalledWith(1);
    });

    it('should exit 1 when maxGzipSize exceeded', async () => {
      setCommandLine({
        engine: 'psychic',
        sourcepath: '/test/dist',
        outputfile: '/test/output.h',
        etag: 'true',
        gzip: 'true',
        basePath: '',
        spa: false,
        analyze: true,
        maxGzipSize: 1,
        exclude: [],
        noindexcheck: false,
        espmethod: 'initSvelteStaticFiles'
      });
      vi.resetModules();
      const { main } = await import('../../src/index');
      main();
      expect(process.exit).toHaveBeenCalledWith(1);
    });

    it('should output a line containing "Total" in console.log', async () => {
      setCommandLine({
        engine: 'psychic',
        sourcepath: '/test/dist',
        outputfile: '/test/output.h',
        etag: 'true',
        gzip: 'true',
        basePath: '',
        spa: false,
        analyze: true,
        exclude: [],
        noindexcheck: false,
        espmethod: 'initSvelteStaticFiles'
      });
      vi.resetModules();
      const { main } = await import('../../src/index');
      main();
      const mockLog = vi.mocked(console.log);
      const allLogs = mockLog.mock.calls.map((call) => call[0]).filter((l): l is string => typeof l === 'string');
      expect(allLogs.some((l) => l.includes('Total'))).toBe(true);
    });

    it('should not reach budget validation that calls console.error when over budget', async () => {
      setCommandLine({
        engine: 'psychic',
        sourcepath: '/test/dist',
        outputfile: '/test/output.h',
        etag: 'true',
        gzip: 'true',
        basePath: '',
        spa: false,
        analyze: true,
        maxSize: 1,
        exclude: [],
        noindexcheck: false,
        espmethod: 'initSvelteStaticFiles'
      });
      vi.resetModules();
      const { main } = await import('../../src/index');
      main();
      expect(console.error).not.toHaveBeenCalledWith(expect.stringContaining('budget exceeded'));
    });
  });

  describe('--manifest', () => {
    beforeEach(() => {
      // clearAllMocks() keeps implementations, so restore the default before each case
      vi.mocked(fs.existsSync).mockImplementation(() => true);
      mockGetFiles.mockReturnValue(new Map([['index.html', makeFileData('<html></html>', 'sha-index')]]));
      mockGzipSync.mockReturnValue(Buffer.from('gz'));
      mockCommandLine({ manifest: true });
    });

    it('should write the manifest next to the output header', async () => {
      withoutPreviousManifest();
      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      expect(writtenManifest()?.path).toBe(MANIFEST_PATH);
      expect(console.log).toHaveBeenCalledWith(`${MANIFEST_PATH} manifest written`);
    });

    it('should record the config and totals in the manifest', async () => {
      withoutPreviousManifest();
      mockCommandLine({ manifest: true, engine: 'async', etag: 'always', gzip: 'compiler' });
      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      const manifest = JSON.parse(writtenManifest()?.body ?? '{}');
      expect(manifest.engine).toBe('async');
      expect(manifest.etag).toBe('always');
      expect(manifest.gzip).toBe('compiler');
      expect(manifest.filecount).toBe(1);
      expect(manifest.size).toBe('<html></html>'.length);
      expect(manifest.generated).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });

    it('should record one entry per file with the full (untruncated) sha256', async () => {
      withoutPreviousManifest();
      mockGetFiles.mockReturnValue(
        new Map([
          ['index.html', makeFileData('<html></html>', 'a'.repeat(64))],
          ['style.css', makeFileData('body {}', 'b'.repeat(64))]
        ])
      );
      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      const manifest = JSON.parse(writtenManifest()?.body ?? '{}');
      expect(manifest.files).toHaveLength(2);
      expect(manifest.files[0]).toEqual({
        path: 'index.html',
        mime: 'text/html',
        size: '<html></html>'.length,
        gzipSize: '<html></html>'.length,
        isGzip: false,
        sha256: 'a'.repeat(64)
      });
      expect(manifest.files[1]?.sha256).toBe('b'.repeat(64));
    });

    it('should report gzipSize as the compressed length for a file that gzips', async () => {
      withoutPreviousManifest();
      // >1024 bytes and compressing to well under 85% is what makes shouldUseGzip() true
      const big = 'x'.repeat(2048);
      mockGetFiles.mockReturnValue(new Map([['app.js', makeFileData(big)]]));
      mockGzipSync.mockReturnValue(Buffer.from('x'.repeat(64)));
      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      const manifest = JSON.parse(writtenManifest()?.body ?? '{}');
      expect(manifest.files[0]).toMatchObject({ isGzip: true, size: 2048, gzipSize: 64 });
      expect(manifest.gzipSize).toBe(64);
    });

    it('should not print a change summary when no previous manifest exists', async () => {
      withoutPreviousManifest();
      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      expect(fs.readFileSync).not.toHaveBeenCalledWith(MANIFEST_PATH, 'utf8');
      expect(loggedLines(console.log).some((l) => l.includes('Change summary'))).toBe(false);
    });

    it('should diff against the previous manifest when one exists', async () => {
      vi.mocked(fs.readFileSync).mockReturnValue(
        JSON.stringify({ files: [{ path: 'gone.css', size: 10, sha256: 'sha-gone' }] })
      );
      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      const summary = loggedLines(console.log).find((l) => l.includes('Change summary'));
      expect(summary).toBeDefined();
      expect(summary).toContain('+ index.html');
      expect(summary).toContain('- gone.css');
    });

    it('should ignore a corrupt previous manifest and still write the new one', async () => {
      vi.mocked(fs.readFileSync).mockReturnValue('{ not json');
      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      expect(writtenManifest()).toBeDefined();
      expect(loggedLines(console.log).some((l) => l.includes('Change summary'))).toBe(false);
      expect(process.exit).not.toHaveBeenCalled();
    });

    it.each(['{}', 'null', '[]', '{"files":{}}'])(
      'should ignore valid JSON of the wrong shape: %s',
      async (content) => {
        vi.mocked(fs.readFileSync).mockReturnValue(content);
        vi.resetModules();
        const { main } = await import('../../src/index');

        expect(() => main()).not.toThrow();
        expect(writtenManifest()).toBeDefined();
        expect(loggedLines(console.log).some((l) => l.includes('Change summary'))).toBe(false);
      }
    );
  });

  describe('MIME type resolution', () => {
    it('should fall back to text/plain and warn for an unknown extension', async () => {
      mockGetFiles.mockReturnValue(new Map([['readme.xyz', makeFileData('hello')]]));
      mockCommandLine();
      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      const sources = mockGetCppCode.mock.calls[0]?.[0] ?? [];
      expect(sources[0]?.mime).toBe('text/plain');
      const warning = loggedLines(console.log).find((l) => l.includes('unknown MIME type'));
      expect(warning).toContain(`'.xyz'`);
      expect(warning).toContain('using text/plain');
    });

    it.each([
      ['app.wasm', 'application/wasm'],
      ['app.webmanifest', 'application/manifest+json'],
      ['photo.avif', 'image/avif']
    ])('should map %s to %s', async (filename, mime) => {
      mockGetFiles.mockReturnValue(new Map([[filename, makeFileData('data')]]));
      mockCommandLine();
      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      const sources = mockGetCppCode.mock.calls[0]?.[0] ?? [];
      expect(sources[0]?.mime).toBe(mime);
    });

    it('should group a file with no extension under the empty extension', async () => {
      mockGetFiles.mockReturnValue(new Map([['LICENSE', makeFileData('MIT')]]));
      mockCommandLine();
      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      const filesByExtension = mockGetCppCode.mock.calls[0]?.[1] ?? [];
      expect(filesByExtension).toEqual([{ extension: '', count: 1 }]);
    });
  });

  describe('error reporting', () => {
    it('should stringify a non-Error thrown by the pipeline', async () => {
      mockGetFiles.mockImplementation(() => {
        throw 'raw string failure';
      });
      mockCommandLine();
      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      expect(console.error).toHaveBeenCalledWith('raw string failure');
      expect(process.exit).toHaveBeenCalledWith(1);
    });

    it('should exit without printing when the error has an empty message', async () => {
      mockGetFiles.mockImplementation(() => {
        // the empty message is the case under test
        throw new Error('');
      });
      mockCommandLine();
      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      expect(console.error).not.toHaveBeenCalled();
      expect(process.exit).toHaveBeenCalledWith(1);
    });
  });

  describe('dry-run with spa unset', () => {
    it('should treat a missing spa option as false', async () => {
      mockGetFiles.mockReturnValue(new Map([['index.html', makeFileData('<html></html>')]]));
      mockGzipSync.mockReturnValue(Buffer.from('gz'));
      mockCommandLine({ dryRun: true, spa: undefined });
      vi.resetModules();
      const { main } = await import('../../src/index');
      main();

      const allLogs = loggedLines(console.log);
      expect(allLogs.find((l) => l.includes('[DRY RUN] Engine:'))).toContain('SPA: no');
      expect(allLogs.some((l) => l.includes('SPA catch-all'))).toBe(false);
    });
  });
});

describe('pipeline robustness', () => {
  const originalExit = process.exit;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    process.exit = vi.fn() as never;
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(fs.existsSync).mockReturnValue(true);
    mockCommandLine();
  });

  afterEach(() => {
    process.exit = originalExit;
    vi.mocked(fs.readFileSync).mockReset();
    vi.restoreAllMocks();
  });

  it('turns a file extension into a valid C++ identifier part', async () => {
    const { updateExtensionGroup } = await import('../../src/index');
    const groups: ExtensionGroup[] = [];
    updateExtensionGroup(groups, 'MY-EXT');
    updateExtensionGroup(groups, 'MY_EXT');
    expect(groups).toEqual([{ extension: 'MY_EXT', count: 2 }]);
  });

  it('does not rewrite a header whose content did not change', async () => {
    vi.mocked(fs.readFileSync).mockReturnValue('mock-cpp-code');
    const { main } = await import('../../src/index');
    main();
    expect(fs.writeFileSync).not.toHaveBeenCalled();
  });

  it('rewrites a header whose content changed', async () => {
    vi.mocked(fs.readFileSync).mockReturnValue('old content');
    const { main } = await import('../../src/index');
    main();
    expect(fs.writeFileSync).toHaveBeenCalledOnce();
  });

  it('reports an argument error as a message instead of a stack trace', async () => {
    const commandLine = await import('../../src/commandLine');
    vi.mocked(commandLine.parseArguments).mockImplementationOnce(() => {
      throw new Error('Unknown flag: --nope');
    });
    process.exit = vi.fn(() => {
      throw new Error('exit');
    }) as never;
    const { main } = await import('../../src/index');
    expect(() => main()).toThrow('exit');
    expect(console.error).toHaveBeenCalledWith('Unknown flag: --nope');
    expect(process.exit).toHaveBeenCalledWith(1);
  });

  it('lists the trailing-slash base path route in a dry run', async () => {
    const { createSourceEntry, formatDryRunRoutes } = await import('../../src/index');
    const source = createSourceEntry(
      'index.html',
      'index_html',
      Buffer.alloc(10),
      Buffer.alloc(5),
      'text/html',
      'h',
      false
    );
    expect(formatDryRunRoutes([source], 'psychic', '/ui', false)).toMatch(/GET \/ui\/ /);
  });

  it('lists percent-encoded routes in a dry run, except for the decoding async engine', async () => {
    const { createSourceEntry, formatDryRunRoutes } = await import('../../src/index');
    const source = createSourceEntry(
      'a b.js',
      'a_b_js',
      Buffer.alloc(10),
      Buffer.alloc(5),
      'text/javascript',
      'h',
      false
    );
    expect(formatDryRunRoutes([source], 'espidf', '', false)).toContain('GET /a%20b.js');
    expect(formatDryRunRoutes([source], 'async', '', false)).toContain('GET /a b.js');
  });
});
