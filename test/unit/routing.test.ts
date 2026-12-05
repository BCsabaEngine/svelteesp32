import { describe, expect, it } from 'vitest';

import type { ICopyFilesArguments } from '../../src/commandLine';
import { type CppCodeSource, getCppCode } from '../../src/cppCode';

type Engine = ICopyFilesArguments['engine'];
type Route = { uri: string; served: string };

const ENGINES: Engine[] = ['psychic', 'async', 'espidf', 'webserver'];

const toDataName = (filename: string): string => filename.replaceAll(/\W/g, '_');

const createSource = (filename: string): CppCodeSource => ({
  filename,
  dataname: toDataName(filename),
  datanameUpperCase: toDataName(filename).toUpperCase(),
  mime: 'text/html',
  content: Buffer.from('content'),
  contentGzip: Buffer.from('gz'),
  isGzip: true,
  sha256: 'ab'.repeat(32)
});

// File names are passed in the order the glob returns them: depth-first, alphabetical
const generate = (engine: Engine, names: string[], basePath: string): string =>
  getCppCode(
    names.map((name) => createSource(name)),
    [],
    {
      engine,
      etag: 'never',
      gzip: 'always',
      sourcepath: 'dist',
      outputfile: 'svelteesp32.h',
      cachetime: 0,
      created: false,
      version: '',
      espmethod: 'initSvelteStaticFiles',
      define: 'SVELTEESP32',
      exclude: [],
      basePath,
      configSource: 'cli'
    }
  );

const parseEspIdfRoutes = (code: string): Route[] => {
  const handlers = new Map(
    code
      .matchAll(/static esp_err_t file_handler_(\w+) [\S\s]*?\(const char \*\)datagzip_(\w+)/g)
      .map((m) => [m[1]!, m[2]!] as const)
  );
  const structs = new Map(
    code
      .matchAll(
        /static const httpd_uri_t (\w+) = {\s*\.uri = "((?:[^"\\]|\\.)*)",[\S\s]*?\.handler = file_handler_(\w+),/g
      )
      .map((m) => [m[1]!, { uri: m[2]!, served: handlers.get(m[3]!)! }] as const)
  );
  return code
    .matchAll(/httpd_register_uri_handler\(server, &(\w+)\)/g)
    .map((m) => structs.get(m[1]!)!)
    .toArray();
};

// Routes in registration order, each with the data array its handler sends
const parseRoutes = (engine: Engine, code: string): Route[] =>
  engine === 'espidf'
    ? parseEspIdfRoutes(code)
    : code
        .split(/(?=server->on\(")/)
        .slice(1)
        .map((chunk) => ({
          uri: /^server->on\("((?:[^"\\]|\\.)*)"/.exec(chunk)![1]!,
          served: /datagzip_(\w+)/.exec(chunk)![1]!
        }));

/**
The matching rule of each library, first match wins:
- ESPAsyncWebServer decodes the URL, then matches the exact uri or anything below `uri + "/"`
- PsychicHttp, esp_http_server and Arduino WebServer compare the percent-encoded request path exactly
*/
const resolve = (engine: Engine, code: string, wirePath: string): string | undefined => {
  const requested = engine === 'async' ? decodeURIComponent(wirePath) : wirePath;
  return parseRoutes(engine, code).find((route) =>
    engine === 'async' ? requested === route.uri || requested.startsWith(`${route.uri}/`) : requested === route.uri
  )?.served;
};

// What a browser puts on the request line
const wire = (urlPath: string): string => new URL(urlPath, 'http://device').pathname;

describe.each(ENGINES)('%s routing', (engine) => {
  it('does not let the base path route shadow files registered after index.html', () => {
    const names = ['assets/app.js', 'index.html', 'static/app.js', 'vite.svg'];
    const code = generate(engine, names, '/ui');
    for (const name of names) expect(resolve(engine, code, `/ui/${name}`), name).toBe(toDataName(name));
  });

  it('serves index.html on the base path with and without a trailing slash', () => {
    const code = generate(engine, ['index.html', 'vite.svg'], '/ui');
    expect(resolve(engine, code, '/ui')).toBe('index_html');
    expect(resolve(engine, code, '/ui/')).toBe('index_html');
  });

  it('serves file names that a browser percent-encodes, and leaves brackets alone', () => {
    const names = ['index.html', 'my photo.png', 'pages/[id].js', 'árvíz.txt'];
    const code = generate(engine, names, '');
    for (const name of names) expect(resolve(engine, code, wire(`/${name}`)), name).toBe(toDataName(name));
  });

  it('registers no route twice when both index.htm and index.html exist', () => {
    const uris = parseRoutes(engine, generate(engine, ['index.htm', 'index.html'], '')).map((r) => r.uri);
    expect(uris).toEqual([...new Set(uris)]);
  });

  it('prefers index.html over index.htm for the default route', () => {
    const code = generate(engine, ['index.htm', 'index.html'], '/ui');
    expect(resolve(engine, code, '/ui')).toBe('index_html');
  });
});
