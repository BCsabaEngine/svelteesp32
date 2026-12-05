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

// isAnyMethod: the route is registered as HTTP_ANY, so the handler must reject methods other than GET/HEAD itself
const genPsychicHandlerBody = (
  d: TemplateData,
  source: TransformedSource,
  path: string,
  isAnyMethod: boolean
): string => {
  const lines: string[] = isAnyMethod
    ? [
        [
          `    if (request->method() != HTTP_GET && request->method() != HTTP_HEAD) {`,
          `      response->setCode(405);`,
          `      response->addHeader("Allow", "GET, HEAD");`,
          `      return response->send();`,
          `    }`
        ].join('\n')
      ]
    : [];
  // RFC 7232 4.1: a 304 must repeat the Cache-Control and ETag a 200 would have carried, otherwise
  // the client cannot refresh the stored response's freshness lifetime and revalidates every time.
  const etagBody = [
    `    if (request->hasHeader("If-None-Match") && strstr(request->header("If-None-Match").c_str(), etag_${source.dataname}) != nullptr) {`,
    `      response->setCode(304);`,
    `      response->addHeader("Cache-Control", "${cacheCtrl(source)}");`,
    `      response->addHeader("ETag", etag_${source.dataname});`,
    `      ${d.definePrefix}_onFileServed("${path}", 304);`,
    `      return response->send();`,
    `    }`
  ].join('\n');
  const etagCheck = gateEtag(d, etagBody);
  if (etagCheck) lines.push(etagCheck);
  lines.push(`    response->setContentType("${source.mime}");`);
  const gzipEncoding = gateGzip(d, source.isGzip ? `    response->addHeader("Content-Encoding", "gzip");` : '', '');
  if (gzipEncoding) lines.push(gzipEncoding);
  // HEAD: same status and headers as GET, but no body. esp-idf's httpd_resp_send() derives
  // Content-Length from the buffer length, so a body-less send always reports Content-Length: 0.
  lines.push(
    genCacheHeaders(d, source, (h, v) => `    response->addHeader("${h}", ${v});`),
    `    if (request->method() != HTTP_HEAD) {`,
    gateGzip(
      d,
      `      response->setContent(datagzip_${source.dataname}, ${source.lengthGzip});`,
      `      response->setContent(data_${source.dataname}, ${source.length});`
    ),
    `    }`,
    `    ${d.definePrefix}_onFileServed("${path}", 200);`,
    `    return response->send();`
  );
  return lines.join('\n');
};

export const genPsychicCpp = (d: TemplateData): string => {
  const lines: string[] = [
    `//engine:   PsychicHttpServer`,
    `//config:   ${d.config}`,
    ...(d.created ? [`//created:  ${d.now}`] : []),
    '//',
    genCommonHeader(d, 'informational'),
    '//',
    '#include <Arduino.h>',
    '#include <PsychicHttp.h>',
    '#include <PsychicHttpsServer.h>',
    '//',
    genDataArrays(d, { elementType: 'uint8_t', isProgmem: false }),
    '//',
    genEtagArrays(d),
    '//',
    genManifest(d),
    '//',
    genHook(d),
    '//',
    '// Http Handlers',
    `void ${d.methodName}(PsychicHttpServer * server) {`
  ];
  // HTTP_ANY keeps GET and HEAD on a single endpoint (psychic matches HTTP_ANY against every method),
  // so HEAD costs no extra PsychicEndpoint. The handler rejects anything but GET/HEAD with a 405.
  for (const source of d.sources) {
    const path = cString(`${d.basePath}/${source.filename}`);
    const uri = `${d.basePath}/${routeName('psychic', source.filename)}`;
    const serverPrefix = source.isDefault && !d.basePath ? 'server->defaultEndpoint = ' : '';
    lines.push(
      '//',
      `// ${source.filename}`,
      `  ${serverPrefix}server->on("${uri}", HTTP_ANY, [](PsychicRequest * request, PsychicResponse * response) {`,
      genPsychicHandlerBody(d, source, path, true),
      `  });`
    );
    if (source.isDefault && d.basePath)
      for (const defaultUri of defaultUris('psychic', d.basePath))
        lines.push(
          '//',
          `// ${source.filename} (base path route)`,
          `  server->on("${defaultUri}", HTTP_ANY, [](PsychicRequest * request, PsychicResponse * response) {`,
          genPsychicHandlerBody(d, source, defaultUri, true),
          `  });`
        );
  }
  // The SPA catch-all stays method-specific: an HTTP_ANY wildcard would shadow API routes the user
  // registers under basePath after this function runs, since psychic matches endpoints in order.
  if (d.spa && d.spaSource && d.basePath) {
    const source = d.spaSource;
    const path = cString(`${d.basePath}/${source.filename}`);
    for (const method of ['HTTP_GET', 'HTTP_HEAD'])
      lines.push(
        '//',
        `// SPA catch-all (${method}): unmatched routes serve ${source.filename}`,
        `  server->on("${d.basePath}/*", ${method}, [](PsychicRequest * request, PsychicResponse * response) {`,
        genPsychicHandlerBody(d, source, path, false),
        `  });`
      );
  }
  lines.push('}');
  return lines.join('\n');
};
