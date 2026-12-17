import { brotliCompressSync, gzipSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import {
  collectManifest,
  ManifestError,
  measure,
  MANIFEST_VERSION,
  parseManifest,
  type OutputBundleLike,
} from './manifest.js';

const VALID_CHUNK = {
  name: 'index',
  fileName: 'assets/index-abc.js',
  kind: 'js',
  isEntry: true,
  isDynamicEntry: false,
  imports: ['assets/vendor-def.js'],
  dynamicImports: [],
  raw: 300,
  gzip: 200,
  brotli: 150,
};

describe('measure', () => {
  it('measures raw, gzip and brotli bytes with node:zlib', () => {
    const code = 'export const answer = 42;\n'.repeat(50);
    const bytes = Buffer.from(code, 'utf8');
    expect(measure(code)).toEqual({
      raw: bytes.byteLength,
      gzip: gzipSync(bytes).byteLength,
      brotli: brotliCompressSync(bytes).byteLength,
    });
  });

  it('counts UTF-8 bytes rather than characters', () => {
    expect(measure('é').raw).toBe(2);
  });

  it('accepts binary contents', () => {
    expect(measure(new Uint8Array([1, 2, 3])).raw).toBe(3);
  });

  it('compresses repetitive code below its raw size', () => {
    const sizes = measure('const x = 1;\n'.repeat(1000));
    expect(sizes.gzip).toBeLessThan(sizes.raw);
    expect(sizes.brotli).toBeLessThan(sizes.raw);
  });
});

describe('collectManifest', () => {
  const bundle: OutputBundleLike = {
    'assets/index-abc.js': {
      type: 'chunk',
      name: 'index',
      fileName: 'assets/index-abc.js',
      code: 'import "./vendor-def.js"; console.log(1);',
      isEntry: true,
      isDynamicEntry: false,
      imports: ['assets/vendor-def.js'],
      dynamicImports: ['assets/settings-ghi.js'],
      viteMetadata: { importedCss: new Set(['assets/index-abc.css']) },
    },
    'assets/settings-ghi.js': {
      type: 'chunk',
      name: 'SettingsPage',
      fileName: 'assets/settings-ghi.js',
      code: 'export default 1;',
      isEntry: false,
      isDynamicEntry: true,
      imports: [],
      dynamicImports: [],
    },
    'assets/index-abc.css': {
      type: 'asset',
      fileName: 'assets/index-abc.css',
      names: ['index.css'],
      source: 'body{margin:0}',
    },
    'assets/unnamed.css': {
      type: 'asset',
      fileName: 'assets/unnamed.css',
      names: [],
      source: new Uint8Array([97]),
    },
    'assets/logo.svg': {
      type: 'asset',
      fileName: 'assets/logo.svg',
      names: ['logo.svg'],
      source: '<svg/>',
    },
  };

  const manifest = collectManifest(bundle);

  it('records JS chunks and CSS files only, sorted by file name', () => {
    expect(manifest.version).toBe(MANIFEST_VERSION);
    expect(manifest.chunks.map((chunk) => chunk.fileName)).toEqual([
      'assets/index-abc.css',
      'assets/index-abc.js',
      'assets/settings-ghi.js',
      'assets/unnamed.css',
    ]);
  });

  it('records static imports followed by linked CSS, and dynamic imports', () => {
    const entry = manifest.chunks.find(
      (chunk) => chunk.fileName === 'assets/index-abc.js'
    );
    expect(entry).toMatchObject({
      name: 'index',
      kind: 'js',
      isEntry: true,
      isDynamicEntry: false,
      imports: ['assets/vendor-def.js', 'assets/index-abc.css'],
      dynamicImports: ['assets/settings-ghi.js'],
      ...measure('import "./vendor-def.js"; console.log(1);'),
    });
  });

  it('records CSS with its asset name, falling back to the file name', () => {
    expect(manifest.chunks[0]).toMatchObject({
      name: 'index.css',
      kind: 'css',
      isEntry: false,
      imports: [],
      raw: 14,
    });
    expect(manifest.chunks[3]?.name).toBe('assets/unnamed.css');
  });

  it('round-trips through JSON and parseManifest', () => {
    expect(parseManifest(JSON.parse(JSON.stringify(manifest)))).toEqual(
      manifest
    );
  });
});

describe('parseManifest', () => {
  it('accepts a valid manifest', () => {
    expect(
      parseManifest({ version: 1, chunks: [VALID_CHUNK] }).chunks[0]
    ).toEqual(VALID_CHUNK);
  });

  it.each([
    [null, 'the manifest must be a JSON object'],
    [[], 'the manifest must be a JSON object'],
    [{ chunks: [] }, 'unsupported manifest version undefined, expected 1'],
    [{ version: 2, chunks: [] }, 'unsupported manifest version 2, expected 1'],
    [{ version: 1 }, 'chunks must be an array'],
    [{ version: 1, chunks: ['x'] }, 'chunks[0] must be an object'],
  ])('rejects %j', (input, message) => {
    expect(() => parseManifest(input)).toThrowError(new ManifestError(message));
  });

  it.each([
    ['kind', 'wasm', 'chunks[0].kind must be "js" or "css"'],
    ['name', '', 'chunks[0].name must be a non-empty string'],
    ['fileName', 7, 'chunks[0].fileName must be a non-empty string'],
    ['isEntry', 'yes', 'chunks[0].isEntry must be a boolean'],
    ['imports', [1], 'chunks[0].imports must be an array of strings'],
    [
      'dynamicImports',
      'x',
      'chunks[0].dynamicImports must be an array of strings',
    ],
    ['raw', -1, 'chunks[0].raw must be a non-negative integer'],
    ['gzip', 1.5, 'chunks[0].gzip must be a non-negative integer'],
    ['brotli', '10', 'chunks[0].brotli must be a non-negative integer'],
  ])('rejects a chunk whose %s is %j', (field, value, message) => {
    expect(() =>
      parseManifest({
        version: 1,
        chunks: [{ ...VALID_CHUNK, [field]: value }],
      })
    ).toThrowError(message);
  });
});
