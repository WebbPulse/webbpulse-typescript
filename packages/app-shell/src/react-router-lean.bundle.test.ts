import { fileURLToPath } from 'node:url';

import { build, type Plugin, type Rolldown } from 'vite';
import { describe, expect, it } from 'vitest';

import { DEFAULT_ROUTE_ERROR_COPY } from './react-router';

const ENTRY_ID = 'virtual:bundle-entry';
const RESOLVED_ENTRY_ID = `\0${ENTRY_ID}`;

const LEAN_ENTRY = fileURLToPath(
  new URL('./react-router-lean.tsx', import.meta.url)
);
const FULL_ENTRY = fileURLToPath(
  new URL('./react-router.tsx', import.meta.url)
);

const DEFAULT_COPY_STRINGS: readonly string[] = [
  DEFAULT_ROUTE_ERROR_COPY.notFound.title,
  DEFAULT_ROUTE_ERROR_COPY.notFound.body,
  DEFAULT_ROUTE_ERROR_COPY.response.title,
  DEFAULT_ROUTE_ERROR_COPY.response.body,
  DEFAULT_ROUTE_ERROR_COPY.chunk.title,
  DEFAULT_ROUTE_ERROR_COPY.chunk.body,
  DEFAULT_ROUTE_ERROR_COPY.error.title,
  DEFAULT_ROUTE_ERROR_COPY.error.body,
  DEFAULT_ROUTE_ERROR_COPY.reloading,
];

/**
 * Serves one in-memory module as the bundle's entry.
 *
 * @param source - The entry module's code.
 * @returns A plugin resolving and loading the entry.
 */
function virtualEntry(source: string): Plugin {
  return {
    name: 'virtual-bundle-entry',
    resolveId: (id) => (id.endsWith(ENTRY_ID) ? RESOLVED_ENTRY_ID : undefined),
    load: (id) => (id === RESOLVED_ENTRY_ID ? source : undefined),
  };
}

/**
 * Bundles an entry for production the way a product's Vite build does, with
 * React and the router left external, and returns the emitted code.
 *
 * @param source - The entry module's code.
 * @returns Every emitted chunk's code, joined.
 * @throws Error when the build returns a watcher instead of its output.
 */
async function bundle(source: string): Promise<string> {
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    plugins: [virtualEntry(source)],
    build: {
      write: false,
      minify: false,
      sourcemap: false,
      lib: { entry: ENTRY_ID, formats: ['es'], fileName: 'entry' },
      rolldownOptions: {
        external: [/^react($|\/)/, 'react-router-dom'],
      },
    },
  });
  const outputs: Rolldown.RolldownOutput[] = Array.isArray(result)
    ? result
    : 'output' in result
      ? [result]
      : [];
  if (outputs.length === 0) throw new Error('the build did not return output');
  return outputs
    .flatMap((output) => output.output)
    .map((file) => (file.type === 'chunk' ? file.code : ''))
    .join('\n');
}

describe('the lean route boundary bundle', () => {
  it('leaves the default fallback copy out of a bundle using only the lean entry', async () => {
    const code = await bundle(
      `export { LeanRouteErrorBoundary } from ${JSON.stringify(LEAN_ENTRY)};`
    );
    expect(code).toContain('function LeanRouteErrorBoundary');
    for (const text of DEFAULT_COPY_STRINGS) expect(code).not.toContain(text);
  });

  it('leaves the default fallback copy out when the lean export comes from the full entry', async () => {
    const code = await bundle(
      `export { LeanRouteErrorBoundary } from ${JSON.stringify(FULL_ENTRY)};`
    );
    expect(code).toContain('function LeanRouteErrorBoundary');
    for (const text of DEFAULT_COPY_STRINGS) expect(code).not.toContain(text);
  });

  it('keeps the default fallback copy in a bundle using RouteErrorBoundary', async () => {
    const code = await bundle(
      `export { RouteErrorBoundary } from ${JSON.stringify(FULL_ENTRY)};`
    );
    for (const text of DEFAULT_COPY_STRINGS) expect(code).toContain(text);
  });
});
