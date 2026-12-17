import { describe, expect, it } from 'vitest';

import { brotliTotal, initialClosure } from './closure.js';
import type { ManifestChunk } from './manifest.js';

/**
 * Builds a manifest chunk for graph tests.
 *
 * @param fileName - The chunk's file name.
 * @param brotli - Its brotli bytes.
 * @param imports - Its static imports.
 * @param dynamicImports - Its dynamic imports.
 * @returns The chunk.
 */
function chunk(
  fileName: string,
  brotli: number,
  imports: string[] = [],
  dynamicImports: string[] = []
): ManifestChunk {
  return {
    name: fileName,
    fileName,
    kind: fileName.endsWith('.css') ? 'css' : 'js',
    isEntry: fileName === 'entry.js',
    isDynamicEntry: false,
    imports,
    dynamicImports,
    raw: brotli * 3,
    gzip: brotli * 2,
    brotli,
  };
}

const CHUNKS = [
  chunk('entry.js', 100, ['vendor.js', 'entry.css'], ['route.js']),
  chunk('vendor.js', 50, ['shared.js']),
  chunk('shared.js', 10, ['vendor.js']),
  chunk('entry.css', 5),
  chunk('route.js', 40, ['shared.js', 'missing.js']),
];

describe('initialClosure', () => {
  it('follows static imports and CSS transitively in visit order', () => {
    expect(
      initialClosure(CHUNKS, 'entry.js').map((item) => item.fileName)
    ).toEqual(['entry.js', 'vendor.js', 'entry.css', 'shared.js']);
  });

  it('never follows dynamic imports', () => {
    expect(
      initialClosure(CHUNKS, 'entry.js').some(
        (item) => item.fileName === 'route.js'
      )
    ).toBe(false);
  });

  it('visits a cycle once and skips imports with no chunk', () => {
    expect(
      initialClosure(CHUNKS, 'route.js').map((item) => item.fileName)
    ).toEqual(['route.js', 'shared.js', 'vendor.js']);
  });

  it('is empty for a root that is not in the manifest', () => {
    expect(initialClosure(CHUNKS, 'nope.js')).toEqual([]);
  });
});

describe('brotliTotal', () => {
  it('sums brotli bytes', () => {
    expect(brotliTotal(initialClosure(CHUNKS, 'entry.js'))).toBe(165);
    expect(brotliTotal([])).toBe(0);
  });
});
