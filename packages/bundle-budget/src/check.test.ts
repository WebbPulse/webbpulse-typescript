import { describe, expect, it } from 'vitest';

import { checkBudgets } from './check.js';
import type { BudgetConfig } from './config.js';
import type { BundleManifest, ManifestChunk } from './manifest.js';

/**
 * Builds a manifest chunk for budget tests.
 *
 * @param fileName - The chunk's file name.
 * @param brotli - Its brotli bytes.
 * @param overrides - Fields to replace.
 * @returns The chunk.
 */
function chunk(
  fileName: string,
  brotli: number,
  overrides: Partial<ManifestChunk> = {}
): ManifestChunk {
  return {
    name: fileName.replace(/^assets\//, '').replace(/-.*$/, ''),
    fileName,
    kind: 'js',
    isEntry: false,
    isDynamicEntry: false,
    imports: [],
    dynamicImports: [],
    raw: brotli * 3,
    gzip: brotli * 2,
    brotli,
    ...overrides,
  };
}

const MANIFEST: BundleManifest = {
  version: 1,
  chunks: [
    chunk('assets/index-a.js', 60_000, {
      isEntry: true,
      imports: ['assets/vendor-b.js', 'assets/index-a.css'],
      dynamicImports: ['assets/settings-c.js', 'assets/admin-d.js'],
    }),
    chunk('assets/vendor-b.js', 90_000),
    chunk('assets/index-a.css', 10_000, { kind: 'css' }),
    chunk('assets/settings-c.js', 20_000, {
      name: 'SettingsPage',
      isDynamicEntry: true,
      imports: ['assets/vendor-b.js', 'assets/forms-e.js'],
    }),
    chunk('assets/admin-d.js', 30_000, {
      name: 'AdminPage',
      isDynamicEntry: true,
      imports: ['assets/forms-e.js'],
    }),
    chunk('assets/forms-e.js', 15_000),
  ],
};

const GENEROUS: BudgetConfig = {
  initial: 160_000,
  perChunk: 90_000,
  total: 225_000,
  routes: [
    { glob: 'SettingsPage', max: 35_000 },
    { glob: 'assets/admin-*.js', max: 45_000 },
  ],
};

describe('checkBudgets', () => {
  it('passes when every budget holds, with limits inclusive', () => {
    const report = checkBudgets(MANIFEST, GENEROUS);
    expect(report.ok).toBe(true);
    expect(report.results).toEqual([
      {
        kind: 'initial',
        subject: 'assets/index-a.js',
        actual: 160_000,
        limit: 160_000,
        ok: true,
        detail: '3 files',
      },
      {
        kind: 'perChunk',
        subject: 'assets/vendor-b.js',
        actual: 90_000,
        limit: 90_000,
        ok: true,
        detail: 'largest chunk',
      },
      {
        kind: 'total',
        subject: 'all chunks',
        actual: 225_000,
        limit: 225_000,
        ok: true,
        detail: '6 files',
      },
      {
        kind: 'route',
        subject: 'SettingsPage',
        actual: 35_000,
        limit: 35_000,
        ok: true,
        detail: 'assets/settings-c.js',
      },
      {
        kind: 'route',
        subject: 'assets/admin-*.js',
        actual: 45_000,
        limit: 45_000,
        ok: true,
        detail: 'assets/admin-d.js',
      },
    ]);
  });

  it('fails the initial budget when the entry closure grows by one byte', () => {
    const report = checkBudgets(MANIFEST, { ...GENEROUS, initial: 159_999 });
    expect(report.ok).toBe(false);
    expect(report.results[0]).toMatchObject({ kind: 'initial', ok: false });
  });

  it('lists every chunk over the per-chunk budget', () => {
    const report = checkBudgets(MANIFEST, { ...GENEROUS, perChunk: 25_000 });
    expect(report.ok).toBe(false);
    expect(
      report.results
        .filter((entry) => entry.kind === 'perChunk')
        .map((entry) => [entry.subject, entry.ok])
    ).toEqual([
      ['assets/index-a.js', false],
      ['assets/vendor-b.js', false],
      ['assets/admin-d.js', false],
    ]);
  });

  it('fails the total budget', () => {
    const report = checkBudgets(MANIFEST, { ...GENEROUS, total: 200_000 });
    expect(report.ok).toBe(false);
    expect(report.results.find((entry) => entry.kind === 'total')?.ok).toBe(
      false
    );
  });

  it('measures a route beyond the initial load and reports the worst match', () => {
    const report = checkBudgets(MANIFEST, {
      ...GENEROUS,
      routes: [{ glob: '*Page', max: 40_000 }],
    });
    expect(report.results.at(-1)).toEqual({
      kind: 'route',
      subject: '*Page',
      actual: 45_000,
      limit: 40_000,
      ok: false,
      detail: 'assets/admin-d.js',
    });
  });

  it('fails a route glob that matches no chunk', () => {
    const report = checkBudgets(MANIFEST, {
      ...GENEROUS,
      routes: [{ glob: 'BillingPage', max: 1 }],
    });
    expect(report.ok).toBe(false);
    expect(report.results.at(-1)).toMatchObject({
      kind: 'route',
      ok: false,
      detail: 'matched no chunk',
    });
  });

  it('checks each entry separately when there are several', () => {
    const report = checkBudgets(
      {
        version: 1,
        chunks: [
          chunk('a.js', 10, { isEntry: true }),
          chunk('b.js', 30, { isEntry: true }),
        ],
      },
      { initial: 20, perChunk: 100, total: 100, routes: [] }
    );
    expect(
      report.results
        .filter((entry) => entry.kind === 'initial')
        .map((entry) => [entry.subject, entry.ok])
    ).toEqual([
      ['a.js', true],
      ['b.js', false],
    ]);
  });

  it('fails when the manifest has no entry chunk', () => {
    const report = checkBudgets(
      { version: 1, chunks: [] },
      { initial: 1, perChunk: 1, total: 1, routes: [] }
    );
    expect(report.ok).toBe(false);
    expect(report.results).toEqual([
      {
        kind: 'initial',
        subject: 'entry',
        actual: 0,
        limit: 1,
        ok: false,
        detail: 'the manifest has no entry chunk',
      },
      {
        kind: 'perChunk',
        subject: 'no chunks',
        actual: 0,
        limit: 1,
        ok: true,
        detail: 'largest chunk',
      },
      {
        kind: 'total',
        subject: 'all chunks',
        actual: 0,
        limit: 1,
        ok: true,
        detail: '0 files',
      },
    ]);
  });
});
