import type { TemplateData, TransformedSource } from './cppCode';
import {
  cacheCtrl,
  cString,
  defaultUris,
  gateEtag,
  gateGzip,
  genCacheHeaders,
  genCommonHeader,
  genDataArrays,
  genEtagArrays,
  genHook,
  genManifest,
  routeName
} from './cppCode';

const genWebserverHandlerBody = (d: TemplateData, source: TransformedSource, path: string): string => {
  const lines: string[] = [];
  // RFC 7232 4.1: a 304 must repeat the Cache-Control and ETag a 200 would have carried, otherwise
  // the client cannot refresh the stored response's freshness lifetime and revalidates every time.
  // send() flushes the accumulated header block, so both sendHeader calls have to precede it.
  const etagBody = [
    `    if (server->hasHeader("If-None-Match") && strstr(server->header("If-None-Match").c_str(), etag_${source.dataname}) != nullptr) {`,
    `      server->sendHeader("Cache-Control", "${cacheCtrl(source)}");`,
    `      server->sendHeader("ETag", etag_${source.dataname});`,
    `      server->send(304);`,
    `      ${d.definePrefix}_onFileServed("${path}", 304);`,
    `      return;`,
    `    }`
  ].join('\n');
  const etagCheck = gateEtag(d, etagBody);
  if (etagCheck) lines.push(etagCheck);
  lines.push(
    genCacheHeaders(d, source, (h, v) => `    server->sendHeader("${h}", ${v});`),
    gateGzip(
      d,
      [
        ...(source.isGzip ? [`    server->sendHeader("Content-Encoding", "gzip");`] : []),
        `    server->setContentLength(${source.lengthGzip});`,
        `    server->send(200, "${source.mime}", "");`,
        `    ${d.definePrefix}_sendChunked(server, datagzip_${source.dataname}, ${source.lengthGzip});`
      ].join('\n'),
      [
        `    server->setContentLength(${source.length});`,
        `    server->send(200, "${source.mime}", "");`,
        `    ${d.definePrefix}_sendChunked(server, data_${source.dataname}, ${source.length});`
      ].join('\n')
    ),
    `    ${d.definePrefix}_onFileServed("${path}", 200);`
  );
  return lines.join('\n');
};

export const genWebserverCpp = (d: TemplateData): string => {
  const lines: string[] = [
    `//engine:   Arduino WebServer`,
    `//config:   ${d.config}`,
    ...(d.created ? [`//created:  ${d.now}`] : []),
    '//',
    genCommonHeader(d, 'none'),
    '//',
    '#include <Arduino.h>',
    '#include <WebServer.h>',
    '//',
    genDataArrays(d, { elementType: 'uint8_t', isProgmem: true }),
    '//',
    genEtagArrays(d),
    '//',
    genManifest(d),
    '//',
    genHook(d),
    '//',
    `// Chunked send helper for PROGMEM data`,
    `static inline void ${d.definePrefix}_sendChunked(WebServer * server, const uint8_t * data, size_t len) {`,
    `  const size_t chunkSize = 4096;`,
    `  for (size_t offset = 0; offset < len; offset += chunkSize) {`,
    `    size_t remaining = len - offset;`,
    `    size_t toSend = remaining < chunkSize ? remaining : chunkSize;`,
    `    server->sendContent_P((const char *)(data + offset), toSend);`,
    `  }`,
    `}`,
    '//',
    '// Http Handlers',
    `void ${d.methodName}(WebServer * server) {`,
    // WebServer only retains request headers it was told to collect, so hasHeader("If-None-Match")
    // is false - and the 304 branch below unreachable - unless we opt in here. Note that a later
    // server->collectHeaders(...) call re-initialises the list and would disable ETag again.
    gateEtag(d, `  server->collectAllHeaders();`)
  ];
  const route = (uri: string, path: string, source: TransformedSource): string[] => [
    `  server->on("${uri}", HTTP_GET, [server]() {`,
    genWebserverHandlerBody(d, source, path),
    `  });`
  ];
  for (const source of d.sources) {
    const uri = `${d.basePath}/${routeName('webserver', source.filename)}`;
    lines.push('//', `// ${source.filename}`, ...route(uri, cString(`${d.basePath}/${source.filename}`), source));
    if (source.isDefault)
      for (const defaultUri of defaultUris('webserver', d.basePath))
        lines.push(...route(defaultUri, defaultUri, source));
  }
  if (d.spa && d.spaSource) {
    const source = d.spaSource;
    const path = cString(`${d.basePath}/${source.filename}`);
    lines.push(
      '//',
      `// SPA catch-all: unmatched routes serve ${source.filename}`,
      `  server->onNotFound([server]() {`,
      `    if (server->method() != HTTP_GET) { server->send(404, "text/plain", "Not found"); return; }`
    );
    if (d.basePath)
      lines.push(
        `    if (!server->uri().startsWith("${d.basePath}/") && server->uri() != "${d.basePath}") { server->send(404, "text/plain", "Not found"); return; }`
      );
    lines.push(genWebserverHandlerBody(d, source, path), `  });`);
  }
  lines.push('}');
  return lines.join('\n');
};
