import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { RC_VALID_KEYS } from '../../src/commandLine';

const root = path.join(__dirname, '../..');
const read = (file: string): string => readFileSync(path.join(root, file), 'utf8');

const packageJson = JSON.parse(read('package.json')) as {
  description: string;
  engines: { node: string };
  scripts: Record<string, string>;
  devDependencies: Record<string, string>;
};

const workflows = readdirSync(path.join(root, '.github/workflows')).map((f) => read(`.github/workflows/${f}`));

// PlatformIO environments as [name, body] pairs
const environments = (ini: string): string[][] =>
  read(ini)
    .split(/^\[env:/m)
    .slice(1)
    .map((block) => [block.slice(0, block.indexOf(']')), block]);

describe('CI', () => {
  it('checks pull requests, so forks are covered', () => {
    expect(read('.github/workflows/ci-dev.yaml')).toMatch(/^\s+pull_request:/m);
  });

  it('gives the dev pipeline a read-only token', () => {
    expect(read('.github/workflows/ci-dev.yaml')).toMatch(/^permissions:\n\s+contents: read$/m);
  });

  it('compiles generated headers with PlatformIO, including the ETag-off compiler arm', () => {
    const compiling = workflows.filter((w) => w.includes('pio run'));
    expect(compiling).not.toHaveLength(0);
    expect(compiling.join('\n')).toContain('_EC_OFF');
  });

  it('pins the third-party tag action to a commit', () => {
    expect(read('.github/workflows/ci-full.yaml')).toMatch(/jaywcjlove\/create-tag-action@[\da-f]{40}\b/);
  });

  it('publishes with npm provenance', () => {
    const release = read('.github/workflows/ci-full.yaml');
    expect(release).toContain('npm publish --provenance');
    expect(release).toContain('id-token: write');
  });

  it('has Dependabot configured', () => {
    expect(existsSync(path.join(root, '.github/dependabot.yml'))).toBe(true);
  });
});

describe('PlatformIO environments', () => {
  it.each([
    ['demo/esp32/platformio.ini', 'ARDUINO_WEBSERVER'],
    ['demo/esp32/platformio.ini', 'ASYNC'],
    ['demo/esp32/platformio.ini', 'PSYCHIC'],
    ['demo/esp32idf/platformio.ini', 'include/ec']
  ])('%s builds the etag=compiler header without ENABLE_ETAG (%s)', (ini, marker) => {
    const matching = environments(ini).filter(
      ([, body]) => body!.includes(marker) && /-I include\/ec\s/.test(body!) && !body!.includes('ENABLE_ETAG')
    );
    expect(matching).not.toHaveLength(0);
  });
});

describe('package metadata', () => {
  it('types Node at the oldest supported major', () => {
    const minimum = /\d+/.exec(packageJson.engines.node)![0];
    expect(packageJson.devDependencies['@types/node']).toMatch(new RegExp(String.raw`^\^${minimum}\.`));
  });

  it.each(['@types/picomatch', 'nodemon', 'ts-node'])('does not depend on %s', (name) => {
    expect(packageJson.devDependencies).not.toHaveProperty([name]);
    expect(Object.values(packageJson.scripts).join('\n')).not.toContain(name);
  });

  it('keeps doc comments in the published type declarations', () => {
    expect(read('tsconfig.json')).toContain('"removeComments": false');
  });

  it('describes more than one engine', () => {
    expect(packageJson.description).toMatch(/ESP-IDF/);
  });
});

describe('docs match the demo configuration', () => {
  const inis = read('demo/esp32/platformio.ini') + read('demo/esp32idf/platformio.ini');
  const platformVersion = /platform-espressif32\/releases\/download\/([\d.-]+)\//.exec(inis)![1]!;
  const asyncVersion = /ESPAsyncWebServer#(v[\d.]+)/.exec(inis)![1]!;
  const psychicVersion = /PsychicHttp#([\d.]+)/.exec(inis)![1]!;

  it('CLAUDE.md names the pinned platform and library versions', () => {
    const notes = read('CLAUDE.md');
    expect(notes).toContain(`\`${platformVersion}\``);
    expect(notes).toContain(`ESPAsyncWebServer#${asyncVersion}`);
    expect(notes).toContain(`PsychicHttp#${psychicVersion}`);
  });

  it('README links the pinned ESPAsyncWebServer version', () => {
    const mentioned = read('README.md')
      .matchAll(/ESPAsyncWebServer[ #](v\d+\.\d+\.\d+)/g)
      .map((m) => m[1])
      .toArray();
    expect(new Set(mentioned)).toEqual(new Set([asyncVersion]));
  });

  it('demo/esp32/README.md matches the pins and the number of environments', () => {
    const notes = read('demo/esp32/README.md');
    expect(notes).toContain(`ESPAsyncWebServer \`${asyncVersion}\``);
    expect(notes).toContain(`There are ${environments('demo/esp32/platformio.ini').length} environments`);
  });

  it('README reports the real HEAD status of the GET-only engines', () => {
    expect(read('README.md')).not.toContain('For **webserver** and **espidf**, HEAD still returns `404`');
  });

  it('the example RC file only uses keys the validator knows', () => {
    const example = JSON.parse(read('.svelteesp32rc.example.json')) as Record<string, unknown>;
    expect(Object.keys(example).filter((key) => !RC_VALID_KEYS.has(key))).toEqual([]);
  });
});
