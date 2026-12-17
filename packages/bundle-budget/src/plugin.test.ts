import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { initialClosure } from './closure.js';
import {
  MANIFEST_PATH,
  parseManifest,
  type BundleManifest,
} from './manifest.js';
import { bundleBudgetPlugin, writeManifest } from './plugin.js';

let root: string;
let manifest: BundleManifest;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'bundle-budget-vite-'));
  await writeFile(
    join(root, 'index.html'),
    '<!doctype html><html><body><script type="module" src="/main.js"></script></body></html>',
    'utf8'
  );
  await writeFile(
    join(root, 'main.js'),
    [
      "import './style.css';",
      "import { greet } from './shared.js';",
      'document.body.textContent = greet("home");',
      "document.body.onclick = () => import('./lazy.js').then((m) => m.run());",
    ].join('\n'),
    'utf8'
  );
  await writeFile(
    join(root, 'shared.js'),
    'export function greet(name) { return `hello ${name}`.repeat(20); }\n',
    'utf8'
  );
  await writeFile(
    join(root, 'lazy.js'),
    "import { greet } from './shared.js';\nexport function run() { console.log(greet('lazy')); }\n",
    'utf8'
  );
  await writeFile(join(root, 'style.css'), 'body { margin: 0; color: red; }\n');
  await build({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [bundleBudgetPlugin()],
    build: { outDir: join(root, 'dist'), minify: false },
  });
  const raw: unknown = JSON.parse(
    await readFile(join(root, 'dist', MANIFEST_PATH), 'utf8')
  );
  manifest = parseManifest(raw);
}, 60_000);

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('bundleBudgetPlugin', () => {
  it('applies to builds only', () => {
    expect(bundleBudgetPlugin()).toMatchObject({
      name: 'webbpulse:bundle-budget',
      apply: 'build',
    });
  });

  it('writes a manifest that validates during vite build', () => {
    expect(manifest.chunks.length).toBeGreaterThanOrEqual(3);
    for (const chunk of manifest.chunks) {
      expect(chunk.raw).toBeGreaterThan(0);
      expect(chunk.gzip).toBeGreaterThan(0);
      expect(chunk.brotli).toBeGreaterThan(0);
    }
  });

  it('records the entry, the lazy chunk and the entry CSS', () => {
    const entry = manifest.chunks.find((chunk) => chunk.isEntry);
    const lazy = manifest.chunks.find((chunk) => chunk.isDynamicEntry);
    expect(entry?.kind).toBe('js');
    expect(lazy?.name).toBe('lazy');
    expect(entry?.dynamicImports).toContain(lazy?.fileName);
    const closure = initialClosure(manifest.chunks, entry?.fileName ?? '');
    expect(closure.some((chunk) => chunk.kind === 'css')).toBe(true);
    expect(closure.some((chunk) => chunk.isDynamicEntry)).toBe(false);
  });
});

describe('writeManifest', () => {
  it('creates the manifest directory and writes formatted JSON', async () => {
    const outDir = join(root, 'other');
    const path = await writeManifest(outDir, { version: 1, chunks: [] });
    expect(path).toBe(join(outDir, MANIFEST_PATH));
    await expect(readFile(path, 'utf8')).resolves.toBe(
      '{\n  "version": 1,\n  "chunks": []\n}\n'
    );
  });
});
