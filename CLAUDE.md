# CLAUDE.md

Guidance for Claude Code (claude.ai/code) when working in this repository.

## Project Overview

TypeScript CLI tool and Vite plugin converting frontend apps (Svelte, React, Angular, Vue) into C++ header files for ESP32/ESP8266 web servers. Gzip compression, ETag support, 4 engines. Node.js >= 24, npm >= 10. MIT licensed (`LICENSE` at repo root, mirrored in `package.json`'s `license` field).

## Commands

```bash
npm run all            # fix + build + typecheck + test:coverage (full validation)
npm run fix            # prettier → eslint --fix → prettier (CI checks format:check + lint:check)
npm run build          # tsc --build --clean && tsc --build --force → dist/
npm run typecheck      # tsc -p tsconfig.test.json — the only thing that type-checks test/
npm run test           # vitest run (also test:watch, test:coverage)
npx vitest run test/unit/file.test.ts -t "test name"   # single file / single test
npx tsx src/index.ts -e psychic -s ./demo/svelte/dist -o ./out.h --etag=always --gzip=always

npm run dev:psychic | dev:async | dev:webserver   # tsx watch → demo/esp32/include/svelteesp32.h
npm run dev:init       # tsx src/cliInit.mts — the `init` wizard
./package.script       # regenerate every demo header variant (no build)
npm run test:esp32     # package.script, then build all 30 demo/esp32 envs
npm run test:esp32idf  # package.script, then build all 11 demo/esp32idf envs
npm run test:all       # both of the above
```

The PlatformIO builds are the **only** tests that compile the handler code against the real libraries. `test/unit/cppCompile.test.ts` syntax-checks just the library-independent part (defines, data/ETag arrays, manifest; every etag × gzip × define combination) with the host compiler, and `routing.test.ts` _models_ each library's matching rule; other unit tests assert on the header as a _string_ and cannot catch a type error, an overload ambiguity, or a broken `#ifdef` arm. Run `npm run test:esp32` after any change to an engine generator. The user runs all PlatformIO builds (`test:esp32`, `test:esp32idf`, `test:all`) manually: suggest the command, never launch it, not even in the background.

## Architecture

- `src/index.ts` — CLI entry; delegates to `commandLine.ts` (parsing, via `parseOrExit.ts`, which turns thrown errors into a message + exit 1 for both `index` and `doctor`) and `pipeline.ts` (execution). Re-exports pipeline utilities as the programmatic/test API.
- `src/pipeline.ts` — `runPipeline()`: compression, MIME types, `--dryrun`, `--analyze`, `--manifest`. Exports `OverBudgetError` (`--maxsize`/`--maxgzipsize`).
- `src/commandLine.ts` — parsing (native `process.argv`), RC files, `$npm_package_*` interpolation, C++ identifier validation. **Validators throw; they must not call `process.exit`** — `validateRcConfig` also runs inside the Vite plugin, where exiting kills the whole build instead of surfacing a plugin error. Exits happen only at the CLI boundary: `parseArguments` (`InvalidEngineError`, `--help`, bare `--version`/`-v`, missing `sourcepath`) and `parseOrExit()` for every other thrown error. `--help`/`--version` are answered before any RC file is read. RC booleans arrive as booleans _or_ `"true"`/`"false"`, checked by key list (`RC_BOOLEAN_KEYS`, `RC_CACHETIME_KEYS`); the `$npm_package_*`-interpolatable fields live in one `INTERPOLATABLE_KEYS` list whose **order is load-bearing** for the "variables found in fields" error message. **RC keys live in three places that must agree**: `RC_VALID_KEYS` (exported; includes editor-only `$schema`, so no "Unknown property" warning), the root `svelteesp32.schema.json`, and the `init` wizard output — `test/unit/rcSchema.test.ts` fails if the schema's properties drift from `RC_VALID_KEYS`. Adding an RC option means updating both; a string option also belongs in `RC_STRING_KEYS`.
- `src/vitePlugin.ts` — Vite plugin (`./vite` entry), runs `runPipeline()` in `closeBundle()`. Two **exclusive** modes that never merge: `svelteESP32()` / `svelteESP32('/path/rc.json')` loads everything from the RC file (`outputfile` required); `svelteESP32({ output, … })` uses the options object and ignores the RC file entirely. `validateRcConfig` normalizes values in place (`'400k'` → bytes), so build arguments from the validated object. RC lookup is cwd, then Vite `root` (`locateRcFile()`, paths then resolve against root), then home.
- `src/file.ts` — glob scan, SHA256, duplicate detection, index.html check. Returns `Map<string, FileData>` (`{ content: Buffer; hash: string }`). Skips pre-compressed `.gz`/`.br` when the original exists; no symlinks; rejects files > 50 MB; `--exclude` goes to tinyglobby's `ignore`.
- `src/cppCode.ts` — shared C++ generation: data/ETag arrays, manifest, hook, `sw()`, `cacheCtrl()`, `gateEtag()`, `gateGzip()`, `genCacheHeaders()`, `computeRouteCount()`, and the route helpers `findDefaultSource()`, `defaultUris()`, `routeName()`, `cString()`. Per-engine modules `cppCode{Psychic,Async,Webserver,EspIdf}.ts` export `gen*Cpp` and **all four** build their header from these helpers — espidf included, parameterized by `genCommonHeader(d, uriHandlerMode)`, `genDataArrays(d, { elementType, isProgmem })`, `genManifest(d, isCStyle)`, `genHook(d, isExternC)`. Do not re-inline a copy into an engine. `genDataArrays` deliberately branches on `d.gzip` itself instead of using `gateGzip`: routing it through the `sw()`-based helper would eagerly build the discarded arm, which is ~4× the payload size.
- `src/doctor.ts` — `svelteesp32 doctor`/`check` (dispatched in `bin/index.js`, which strips the subcommand from `argv`). `runChecks()` is pure over the `getFiles()` map and returns `Finding[]`; `main()` parses through `parseOrExit()`, calls `getFiles` with `noIndexCheck: true` (a missing index is a finding, not an exception) and exits 1 on errors (or any finding with `--strict`, stripped from `argv` before parsing). Reuses `toDataName`/`findIdentifierCollisions` from `pipeline.ts` — never a second copy. The 512-char URI limit is esp_http_server's Kconfig default and applies to psychic/espidf only.
- Also `initCommand.ts`, `parseOrExit.ts`, `errorMessages.ts`, `consoleColor.ts`, `cliInit.mts`.

Pipeline: file collection → MIME/SHA256 → gzip (level 9, > 1024 B, > 15 % reduction) → per-engine codegen → C++ header.

CLI options: see README / `--help`. RC files (`.svelteesp32rc[.json]` in cwd, home, or `--config=path`) need a **relative** `outputfile` (absolute throws) and take booleans as booleans or `"true"`/`"false"`.

### Engines

- **psychic** — PsychicHttpServer V2-style API, ESP32 only. GET+HEAD.
- **async** — ESPAsyncWebServer, ESP32/ESP8266, PROGMEM. GET+HEAD.
- **espidf** — native ESP-IDF, `unsigned char` arrays with `(const char *)` casts. GET only.
- **webserver** — Arduino WebServer, ESP32, PROGMEM, synchronous (needs `handleClient()`). GET only.

### Verifying engine behaviour against the real libraries

Do not reason from memory about what these libraries do — the sources are on disk after a PlatformIO build and routinely contradict the obvious assumption (psychic does _not_ put endpoints in the esp-idf handler table; no library suppresses a HEAD body for you):

- `demo/esp32/.pio/libdeps/<env>/{PsychicHttp,ESPAsyncWebServer}/src/` — pinned in `lib_deps` to `hoeken/PsychicHttp#3.1.2` / `ESP32Async/ESPAsyncWebServer#v3.12.1`
- `~/.platformio/packages/framework-arduinoespressif32/libraries/WebServer/src/`
- `~/.platformio/packages/framework-espidf/components/esp_http_server/src/`

Both demos pin `platform` to a **pioarduino** `platform-espressif32` release zip (`55.03.313`), not the bare `espressif32` — that resolves from the PlatformIO registry to Espressif's _official_ platform (6.x, IDF 5.1.x), a different toolchain. The release fixes every package version `pio run` prints; they move as a set. To bump: edit the URL in **both** inis, then `pio pkg update -d demo/esp32 -d demo/esp32idf`.

## Generated C++

Notes on HTTP HEAD, route URIs, the manifest, identifier collisions, the ETag / `304` / `Cache-Control` rules, URI-handler counts and `--spa` live in `src/CLAUDE.md` and load when working under `src/`. Read it before changing generator output or the tests that assert on it.

## Demos

Details (header variant dirs, gitignored generated headers, `credentials.h`, the hand-written `/api/*` handlers used as the route-registration reference) live in `demo/CLAUDE.md` and load when working under `demo/`. The generated `include/**/*.h` headers never appear in `git diff` — regenerate via `./package.script`, don't hand-edit.

## Testing (Vitest)

Tests in `test/unit/`, fixtures in `test/fixtures/sample-files/`. `repoConsistency.test.ts` checks CI files, package metadata, demo envs and doc version pins — bumping a pin in `platformio.ini` means updating CLAUDE.md and README too.

- Mock fs with `vi.mock('node:fs')` + memfs. Dynamic imports for commandLine tests (side effects), with `vi.resetModules()` in `beforeEach`.
- `cppCodeEspIdf.ts` and `cppCodeWebserver.ts` have dedicated test files; **psychic and async do not** — assert their output in `test/unit/cppCode.test.ts`, which drives every engine through the public `getCppCode(sources, filesByExtension, options)` rather than `gen*Cpp` directly.
- No `pipeline.test.ts` — `runPipeline()` is covered indirectly via `index.test.ts` and `changesummary.test.ts`.
- **Vitest does not type-check** (esbuild strips types). `tsconfig.json` excludes `test/`, so `tsconfig.test.json` covers it — `bundler` resolution, because the tests import extensionlessly. Run `npm run typecheck`; it is in `npm run all` and in CI.
- Coverage thresholds (`vitest.config.mts`) are enforced in CI — both workflows run `npm run test:coverage`, not `npm run test`, because vitest only checks thresholds under `--coverage`.

## Conventions

- **TypeScript**: strict, per `tsconfig.json`; index-signature reads must be `obj['key']` (`noPropertyAccessFromIndexSignature`).
- **ESLint**: TypeScript + Prettier + simple-import-sort. Rules that bite when writing new code:
  - **`curly: "multi"`** — braces only for multi-statement blocks; single-statement `if`/`else`/`for` must **not** have braces.
  - **`consistent-type-imports` with `fixStyle: inline-type-imports`** — one import statement per module with `type` inline: `import { type CppCodeSource, getCppCode } from './cppCode'`, never a separate `import type { … }` line.
  - **`method-signature-style: property`** — interface methods declared as `fn: (a: string) => void`, not `fn(a: string): void`.
  - Typed rules apply to **`src/**` only** (that's where `projectService` is enabled): `switch-exhaustiveness-check`, `no-unnecessary-condition`, `prefer-readonly`, `no-floating-promises`, `require-array-sort-compare`, `no-unnecessary-type-assertion`. Tests are not held to these, so a pattern that passes in `test/` may still fail lint in `src/`.
  - `demo/` is excluded from **both** ESLint and Prettier — the generated headers and the demo frontend have their own toolchains.
- **README "What's New"**: minor and major versions only — no patch versions; fold them into the parent minor entry.

## CI / release

Both workflows (`ci-dev.yaml` on any non-main branch, `ci-full.yaml` on main) run the same gate on a **Node 24/26 matrix**: `format:check` → `lint:check` → `build` → `typecheck` → `test:coverage`. Formatting and lint are checked, not fixed — run `npm run fix` before pushing. `ci-dev.yaml` also runs for fork pull requests and has a `firmware` job compiling a subset of the PlatformIO envs.

**A push to `main` publishes.** `ci-full.yaml` tags from `package.json`'s `version` (`create-tag-action`, `release: true`) and then `npm publish`es — so the version bump in `package.json` _is_ the release trigger, and merging with a version that is already tagged silently skips the publish job instead of failing. The npm tarball ships only `bin/*.js`, `dist/**` and `svelteesp32.schema.json` (`files`), with two entry points in `exports`: `.` → `dist/index.js` and `./vite` → `dist/vitePlugin.js`.
