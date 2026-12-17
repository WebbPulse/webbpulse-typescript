/**
 * Static-import closures over the manifest's chunk graph.
 */

import type { ManifestChunk } from './manifest.js';

/**
 * Collects a chunk and everything it loads eagerly.
 *
 * Follows `imports` (static JavaScript imports and linked CSS) transitively,
 * never `dynamicImports`. Import names with no chunk in the manifest are
 * skipped, and cycles are visited once.
 *
 * @param chunks - Every chunk in the manifest.
 * @param rootFileName - The file name to start from, usually an entry chunk.
 * @returns The closure in visit order, starting with the root; empty when the
 *   root is not in the manifest.
 */
export function initialClosure(
  chunks: readonly ManifestChunk[],
  rootFileName: string
): ManifestChunk[] {
  const byFileName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
  const visited = new Set<string>();
  const closure: ManifestChunk[] = [];
  const pending = [rootFileName];
  for (const fileName of pending) {
    const chunk = byFileName.get(fileName);
    if (chunk === undefined || visited.has(chunk.fileName)) {
      continue;
    }
    visited.add(chunk.fileName);
    closure.push(chunk);
    pending.push(...chunk.imports);
  }
  return closure;
}

/**
 * Sums the brotli bytes of a set of chunks.
 *
 * @param chunks - The chunks to add up.
 * @returns The total brotli bytes.
 */
export function brotliTotal(chunks: readonly ManifestChunk[]): number {
  return chunks.reduce((sum, chunk) => sum + chunk.brotli, 0);
}
