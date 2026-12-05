import { existsSync } from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadRcFileConfig, validateRcConfig } from '../../src/commandLine';
import { svelteESP32 } from '../../src/vitePlugin';

vi.mock('node:fs', () => ({
  existsSync: vi.fn(() => true)
}));

vi.mock('../../src/pipeline', () => ({
  runPipeline: vi.fn()
}));

vi.mock('../../src/commandLine', () => ({
  loadRcFileConfig: vi.fn(() => ({})),
  validateRcConfig: vi.fn(),
  validateBasePath: vi.fn((v: string) => {
    if (v !== '' && !v.startsWith('/')) throw new Error(`basePath must start with /: ${v}`);
    if (v.endsWith('/')) throw new Error(`basePath must not end with /: ${v}`);
    if (v.includes('//')) throw new Error(`basePath must not contain //: ${v}`);
    if (v.includes('"')) throw new Error(`basePath must not contain double quotes: ${v}`);
    if (v.includes('\\')) throw new Error(`basePath must not contain backslashes: ${v}`);
    return v;
  })
}));

const mockConfig = { build: { outDir: 'dist' } };

describe('vitePlugin', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(loadRcFileConfig).mockReturnValue({});
    vi.mocked(existsSync).mockReturnValue(true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should return a plugin with name svelteesp32', () => {
    const plugin = svelteESP32({ output: './esp32/output.h' });
    expect(plugin.name).toBe('svelteesp32');
  });

  it('should have configResolved and closeBundle hooks', () => {
    const plugin = svelteESP32({ output: './esp32/output.h' });
    expect(typeof plugin.configResolved).toBe('function');
    expect(typeof plugin.closeBundle).toBe('function');
  });

  it('should only apply on build so the dev server never fires closeBundle', () => {
    const plugin = svelteESP32({ output: './esp32/output.h' });
    expect(plugin.apply).toBe('build');
  });

  it('should enforce post so it runs after plugins that emit into outDir', () => {
    const plugin = svelteESP32({ output: './esp32/output.h' });
    expect(plugin.enforce).toBe('post');
  });

  describe('plugin options mode', () => {
    it('should call runPipeline with defaults after configResolved', async () => {
      const { runPipeline } = await import('../../src/pipeline');

      const plugin = svelteESP32({ output: './esp32/output.h' });
      plugin.configResolved(mockConfig);
      plugin.closeBundle();

      expect(runPipeline).toHaveBeenCalledOnce();
      const options = vi.mocked(runPipeline).mock.calls[0]?.[0];
      expect(options?.engine).toBe('psychic');
      expect(options?.sourcepath).toBe('dist');
      expect(options?.etag).toBe('never');
      expect(options?.gzip).toBe('always');
      expect(options?.cachetime).toBe(0);
      expect(options?.espmethod).toBe('initSvelteStaticFiles');
      expect(options?.define).toBe('SVELTEESP32');
      expect(options?.exclude).toEqual([]);
      expect(options?.basePath).toBe('');
      expect(options?.created).toBe(false);
      expect(options?.version).toBe('');
    });

    it('should set configSource to vite', async () => {
      const { runPipeline } = await import('../../src/pipeline');

      const plugin = svelteESP32({ output: './output.h' });
      plugin.configResolved(mockConfig);
      plugin.closeBundle();

      const options = vi.mocked(runPipeline).mock.calls[0]?.[0];
      expect(options?.configSource).toBe('vite');
    });

    it('should resolve output path relative to cwd', async () => {
      const { runPipeline } = await import('../../src/pipeline');

      const plugin = svelteESP32({ output: './esp32/output.h' });
      plugin.configResolved(mockConfig);
      plugin.closeBundle();

      const options = vi.mocked(runPipeline).mock.calls[0]?.[0];
      expect(options?.outputfile).toMatch(/esp32[/\\]output\.h$/);
    });

    it('should use explicit sourcepath over build.outDir', async () => {
      const { runPipeline } = await import('../../src/pipeline');

      const plugin = svelteESP32({ output: './output.h', sourcepath: './custom/dist' });
      plugin.configResolved(mockConfig);
      plugin.closeBundle();

      const options = vi.mocked(runPipeline).mock.calls[0]?.[0];
      expect(options?.sourcepath).toBe('./custom/dist');
    });

    it('should pass all provided options to runPipeline', async () => {
      const { runPipeline } = await import('../../src/pipeline');

      const plugin = svelteESP32({
        output: './output.h',
        engine: 'async',
        etag: 'always',
        gzip: 'compiler',
        cachetime: 3600,
        cachetimehtml: 0,
        cachetimeassets: 86_400,
        exclude: ['*.map', '*.txt'],
        basepath: '/ui',
        espmethod: 'initFiles',
        define: 'MYAPP',
        version: '1.0.0',
        created: true,
        spa: true,
        manifest: true,
        noindexcheck: true,
        maxsize: 400_000,
        maxgzipsize: 150_000
      });
      plugin.configResolved(mockConfig);
      plugin.closeBundle();

      const options = vi.mocked(runPipeline).mock.calls[0]?.[0];
      expect(options?.engine).toBe('async');
      expect(options?.etag).toBe('always');
      expect(options?.gzip).toBe('compiler');
      expect(options?.cachetime).toBe(3600);
      expect(options?.cachetimeHtml).toBe(0);
      expect(options?.cachetimeAssets).toBe(86_400);
      expect(options?.exclude).toEqual(['*.map', '*.txt']);
      expect(options?.basePath).toBe('/ui');
      expect(options?.espmethod).toBe('initFiles');
      expect(options?.define).toBe('MYAPP');
      expect(options?.version).toBe('1.0.0');
      expect(options?.created).toBe(true);
      expect(options?.spa).toBe(true);
      expect(options?.manifest).toBe(true);
      expect(options?.noIndexCheck).toBe(true);
      expect(options?.maxSize).toBe(400_000);
      expect(options?.maxGzipSize).toBe(150_000);
    });

    it('should use build.outDir when no explicit sourcepath given', async () => {
      const { runPipeline } = await import('../../src/pipeline');

      const plugin = svelteESP32({ output: './output.h' });
      plugin.configResolved({ build: { outDir: 'public/build' } });
      plugin.closeBundle();

      const options = vi.mocked(runPipeline).mock.calls[0]?.[0];
      expect(options?.sourcepath).toBe('public/build');
    });

    it('should resolve build.outDir against the Vite root when one is given', async () => {
      const { runPipeline } = await import('../../src/pipeline');

      const plugin = svelteESP32({ output: './output.h' });
      plugin.configResolved({ root: '/work/app', build: { outDir: 'dist' } });
      plugin.closeBundle();

      const options = vi.mocked(runPipeline).mock.calls[0]?.[0];
      expect(options?.sourcepath).toBe(path.resolve('/work/app', 'dist'));
    });

    it('should validate the options with the shared RC validator, without the plugin-only output key', () => {
      const plugin = svelteESP32({ output: './output.h', engine: 'async', version: 'v1' });
      plugin.configResolved(mockConfig);
      plugin.closeBundle();

      expect(validateRcConfig).toHaveBeenCalledWith({ engine: 'async', version: 'v1' }, 'plugin options');
    });

    it('should surface validation errors from the options', () => {
      vi.mocked(validateRcConfig).mockImplementationOnce(() => {
        throw new Error('Invalid etag: sometimes');
      });
      const plugin = svelteESP32({ output: './output.h' });
      plugin.configResolved(mockConfig);
      expect(() => plugin.closeBundle()).toThrow('Invalid etag: sometimes');
    });

    it('should throw a clear error when the source directory does not exist', async () => {
      const { runPipeline } = await import('../../src/pipeline');
      vi.mocked(existsSync).mockReturnValue(false);

      const plugin = svelteESP32({ output: './output.h', sourcepath: './missing' });
      plugin.configResolved(mockConfig);
      expect(() => plugin.closeBundle()).toThrow('sourcepath does not exist');
      expect(runPipeline).not.toHaveBeenCalled();
    });

    it('should fall back to "dist" if configResolved was not called', async () => {
      const { runPipeline } = await import('../../src/pipeline');

      const plugin = svelteESP32({ output: './output.h' });
      plugin.closeBundle();

      const options = vi.mocked(runPipeline).mock.calls[0]?.[0];
      expect(options?.sourcepath).toBe('dist');
    });

    it('should throw for invalid basepath (missing leading slash)', () => {
      const plugin = svelteESP32({ output: './output.h', basepath: 'ui' });
      plugin.configResolved(mockConfig);
      expect(() => plugin.closeBundle()).toThrow('basePath must start with /');
    });

    it('should throw for basepath with trailing slash', () => {
      const plugin = svelteESP32({ output: './output.h', basepath: '/ui/' });
      plugin.configResolved(mockConfig);
      expect(() => plugin.closeBundle()).toThrow('basePath must not end with /');
    });

    it('should propagate runPipeline errors', async () => {
      const { runPipeline } = await import('../../src/pipeline');
      vi.mocked(runPipeline).mockImplementationOnce(() => {
        throw new Error('pipeline failed');
      });

      const plugin = svelteESP32({ output: './output.h' });
      plugin.configResolved(mockConfig);
      expect(() => plugin.closeBundle()).toThrow('pipeline failed');
    });

    it('should throw when output is not provided in plugin options mode', () => {
      const plugin = svelteESP32({});
      plugin.configResolved(mockConfig);
      expect(() => plugin.closeBundle()).toThrow('output is required');
    });

    it('should not call loadRcFileConfig in plugin options mode', () => {
      const plugin = svelteESP32({ output: './output.h' });
      plugin.configResolved(mockConfig);
      plugin.closeBundle();

      expect(loadRcFileConfig).not.toHaveBeenCalled();
    });
  });

  describe('RC file mode', () => {
    it('should set configSource to rcfile', async () => {
      const { runPipeline } = await import('../../src/pipeline');
      vi.mocked(loadRcFileConfig).mockReturnValue({ outputfile: './rc-output.h' });

      const plugin = svelteESP32();
      plugin.configResolved(mockConfig);
      plugin.closeBundle();

      const options = vi.mocked(runPipeline).mock.calls[0]?.[0];
      expect(options?.configSource).toBe('rcfile');
    });

    it('should use RC file values when called with no argument', async () => {
      const { runPipeline } = await import('../../src/pipeline');
      vi.mocked(loadRcFileConfig).mockReturnValue({
        outputfile: './rc-output.h',
        engine: 'async',
        etag: 'always',
        gzip: 'never',
        cachetime: 7200,
        sourcepath: './rc-dist'
      });

      const plugin = svelteESP32();
      plugin.configResolved(mockConfig);
      plugin.closeBundle();

      const options = vi.mocked(runPipeline).mock.calls[0]?.[0];
      expect(options?.engine).toBe('async');
      expect(options?.etag).toBe('always');
      expect(options?.gzip).toBe('never');
      expect(options?.cachetime).toBe(7200);
      expect(options?.sourcepath).toBe('./rc-dist');
      expect(options?.outputfile).toMatch(/rc-output\.h$/);
    });

    it('should throw when RC file does not provide outputfile', () => {
      vi.mocked(loadRcFileConfig).mockReturnValue({});

      const plugin = svelteESP32();
      plugin.configResolved(mockConfig);
      expect(() => plugin.closeBundle()).toThrow('output is required');
    });

    it('should use build.outDir as sourcepath fallback in RC file mode', async () => {
      const { runPipeline } = await import('../../src/pipeline');
      vi.mocked(loadRcFileConfig).mockReturnValue({ outputfile: './output.h' });

      const plugin = svelteESP32();
      plugin.configResolved({ build: { outDir: 'vite-dist' } });
      plugin.closeBundle();

      const options = vi.mocked(runPipeline).mock.calls[0]?.[0];
      expect(options?.sourcepath).toBe('vite-dist');
    });

    it('should accept a string path for a custom RC file', () => {
      vi.mocked(loadRcFileConfig).mockReturnValue({ outputfile: './output.h' });

      const plugin = svelteESP32('./custom.rc.json');
      plugin.configResolved(mockConfig);
      plugin.closeBundle();

      expect(loadRcFileConfig).toHaveBeenCalledWith('./custom.rc.json');
    });

    it('should coerce boolean strings from RC file for noindexcheck, spa, manifest', async () => {
      const { runPipeline } = await import('../../src/pipeline');
      vi.mocked(loadRcFileConfig).mockReturnValue({
        outputfile: './output.h',
        noindexcheck: 'true',
        spa: 'false',
        manifest: 'true'
      });

      const plugin = svelteESP32();
      plugin.configResolved(mockConfig);
      plugin.closeBundle();

      const options = vi.mocked(runPipeline).mock.calls[0]?.[0];
      expect(options?.noIndexCheck).toBe(true);
      expect(options?.spa).toBe(false);
      expect(options?.manifest).toBe(true);
    });

    it('should use RC cachetimehtml and cachetimeassets', async () => {
      const { runPipeline } = await import('../../src/pipeline');
      vi.mocked(loadRcFileConfig).mockReturnValue({
        outputfile: './output.h',
        cachetimehtml: 300,
        cachetimeassets: 86_400
      });

      const plugin = svelteESP32();
      plugin.configResolved(mockConfig);
      plugin.closeBundle();

      const options = vi.mocked(runPipeline).mock.calls[0]?.[0];
      expect(options?.cachetimeHtml).toBe(300);
      expect(options?.cachetimeAssets).toBe(86_400);
    });
  });
});

const runPlugin = async (
  plugin: ReturnType<typeof svelteESP32>,
  config: { root?: string; build: { outDir: string } }
) => {
  const { runPipeline } = await import('../../src/pipeline');
  plugin.configResolved(config);
  plugin.closeBundle();
  return vi.mocked(runPipeline).mock.calls[0]?.[0];
};

describe('vitePlugin configuration handling', () => {
  const projectRoot = path.resolve('/project/web');
  const rootConfig = { root: projectRoot, build: { outDir: 'dist' } };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(loadRcFileConfig).mockReturnValue({});
    vi.mocked(existsSync).mockReturnValue(true);
  });

  it('applies a size budget given as a string from a JavaScript config', async () => {
    vi.mocked(validateRcConfig).mockImplementationOnce((config) => {
      (config as Record<string, unknown>)['maxsize'] = 409_600;
      return config as ReturnType<typeof validateRcConfig>;
    });
    const options = await runPlugin(svelteESP32({ output: 'o.h', maxsize: '400k' as unknown as number }), mockConfig);
    expect(options?.maxSize).toBe(409_600);
  });

  it('falls back to an RC file in the Vite root and resolves its paths there', async () => {
    vi.mocked(existsSync).mockImplementation((p) => String(p).startsWith(projectRoot));
    vi.mocked(loadRcFileConfig).mockReturnValue({ outputfile: '../fw/web.h' });
    const options = await runPlugin(svelteESP32(), rootConfig);
    expect(loadRcFileConfig).toHaveBeenCalledWith(path.join(projectRoot, '.svelteesp32rc.json'));
    expect(options?.outputfile).toBe(path.resolve(projectRoot, '../fw/web.h'));
  });

  it('resolves an explicit relative RC path against the Vite root when only the file there exists', async () => {
    vi.mocked(existsSync).mockImplementation((p) => String(p).startsWith(projectRoot));
    vi.mocked(loadRcFileConfig).mockReturnValue({ outputfile: 'web.h', sourcepath: 'build' });
    const options = await runPlugin(svelteESP32('custom.json'), rootConfig);
    expect(loadRcFileConfig).toHaveBeenCalledWith(path.join(projectRoot, 'custom.json'));
    expect(options?.sourcepath).toBe(path.join(projectRoot, 'build'));
  });

  it('prefers an RC file in the working directory, as before', async () => {
    vi.mocked(loadRcFileConfig).mockReturnValue({ outputfile: 'web.h' });
    const options = await runPlugin(svelteESP32(), rootConfig);
    expect(loadRcFileConfig).toHaveBeenCalledWith(undefined);
    expect(options?.outputfile).toBe(path.resolve('web.h'));
  });

  it.each([
    ['dryrun', 'dryRun'],
    ['analyze', 'analyze']
  ] as const)('honours %s from the RC file', async (key, property) => {
    vi.mocked(loadRcFileConfig).mockReturnValue({ outputfile: 'o.h', [key]: 'true' });
    const options = await runPlugin(svelteESP32(), mockConfig);
    expect(options?.[property]).toBe(true);
  });
});
