/**
 * The Vite plugin that records every emitted chunk for the budget check.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

import type { Plugin } from 'vite';

import {
  collectManifest,
  MANIFEST_PATH,
  type BundleManifest,
  type OutputBundleLike,
} from './manifest.js';

/**
 * Writes a manifest into a build output directory.
 *
 * @param outDir - The build output directory.
 * @param manifest - The manifest to write.
 * @returns The absolute path written.
 */
export async function writeManifest(
  outDir: string,
  manifest: BundleManifest
): Promise<string> {
  const path = resolve(outDir, MANIFEST_PATH);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return path;
}

/**
 * Creates the Vite plugin that writes `<outDir>/.bundle-budget/manifest.json`
 * after `vite build`, measuring each emitted JavaScript chunk and CSS file
 * raw, gzipped and brotli-compressed.
 *
 * Add it to `plugins` in `vite.config.ts`; it only runs for builds, never for
 * the dev server. The CLI `webbpulse-bundle-budget` reads the manifest.
 *
 * @returns The Vite plugin.
 */
export function bundleBudgetPlugin(): Plugin {
  return {
    name: 'webbpulse:bundle-budget',
    apply: 'build',
    async writeBundle(options, bundle) {
      const outDir = options.dir ?? dirname(options.file ?? 'dist/index.js');
      const outputs: OutputBundleLike = bundle;
      await writeManifest(outDir, collectManifest(outputs));
    },
  };
}
