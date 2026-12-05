import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { ICopyFilesArguments } from '../../src/commandLine';
import { type CppCodeSource, getCppCode } from '../../src/cppCode';

type TriState = ICopyFilesArguments['etag'];

const MODES: TriState[] = ['always', 'never', 'compiler'];

const TARGETS = [
  { engine: 'async', compiler: 'c++', file: 'main.cpp', standard: '-std=gnu++17' },
  { engine: 'espidf', compiler: 'cc', file: 'main.c', standard: '-std=gnu11' }
] as const;

const createSource = (filename: string): CppCodeSource => {
  const dataname = filename.replaceAll(/\W/g, '_');
  return {
    filename,
    dataname,
    datanameUpperCase: dataname.toUpperCase(),
    mime: 'text/html',
    content: Buffer.from('content'),
    contentGzip: Buffer.from('gz'),
    isGzip: true,
    sha256: 'ab'.repeat(32)
  };
};

const generate = (engine: ICopyFilesArguments['engine'], etag: TriState, gzip: TriState, names: string[]): string =>
  getCppCode(
    names.map((name) => createSource(name)),
    [{ extension: 'HTML', count: names.length }],
    {
      engine,
      etag,
      gzip,
      sourcepath: 'dist',
      outputfile: 'svelteesp32.h',
      cachetime: 0,
      created: false,
      version: '',
      espmethod: 'initSvelteStaticFiles',
      define: 'SVELTEESP32',
      exclude: [],
      basePath: '',
      configSource: 'cli'
    }
  );

// Everything above the hook, minus the framework includes: plain C/C++ that needs no web server library
const libraryIndependentPart = (code: string): string =>
  [
    '#include <stdint.h>',
    '#include <stddef.h>',
    '#define PROGMEM',
    ...code
      .slice(0, code.indexOf('// File served hook'))
      .split('\n')
      .filter((line) => !line.startsWith('#include '))
  ].join('\n');

const hasCompiler = (command: string): boolean => spawnSync(command, ['--version']).status === 0;

describe.skipIf(TARGETS.some((t) => !hasCompiler(t.compiler)))('generated header compiles', () => {
  let directory: string;

  beforeAll(() => {
    directory = mkdtempSync(path.join(tmpdir(), 'svelteesp32-'));
  });

  afterAll(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  const compile = (target: (typeof TARGETS)[number], code: string, defines: string[], includes = 1): string => {
    writeFileSync(path.join(directory, 'svelteesp32.h'), libraryIndependentPart(code));
    const main = path.join(directory, target.file);
    writeFileSync(
      main,
      `${'#include "svelteesp32.h"\n'.repeat(includes)}int main(void) { return (int)SVELTEESP32_FILE_COUNT; }\n`
    );
    const flags = defines.map((define) => `-D${define}`);
    const result = spawnSync(target.compiler, [target.standard, '-fsyntax-only', ...flags, main], { encoding: 'utf8' });
    return result.status === 0 ? '' : result.stderr;
  };

  const matrix = TARGETS.flatMap((target) =>
    MODES.flatMap((etag) =>
      MODES.flatMap((gzip) =>
        (etag === 'compiler' ? [false, true] : [false]).flatMap((isEtagDefined) =>
          (gzip === 'compiler' ? [false, true] : [false]).map((isGzipDefined) => ({
            target,
            engine: target.engine,
            etag,
            gzip,
            defines: [
              ...(isEtagDefined ? ['SVELTEESP32_ENABLE_ETAG'] : []),
              ...(isGzipDefined ? ['SVELTEESP32_ENABLE_GZIP'] : [])
            ]
          }))
        )
      )
    )
  );

  it.each(matrix)('$engine etag=$etag gzip=$gzip defines=$defines', ({ target, etag, gzip, defines }) => {
    const code = generate(target.engine, etag, gzip, ['index.html', 'assets/app.js']);
    expect(compile(target, code, defines)).toBe('');
  });

  // As happens when two other headers both pull it in
  it.each(TARGETS)('$engine can be included twice', (target) => {
    const code = generate(target.engine, 'always', 'always', ['index.html']);
    expect(compile(target, code, [], 2)).toBe('');
  });

  it.each(TARGETS)('$engine escapes a double quote in a file name', (target) => {
    const code = generate(target.engine, 'always', 'always', ['index.html', 'say "hi".txt']);
    expect(compile(target, code, [])).toBe('');
  });
});
