/**
 * Checks a manifest against budgets and reports every budget's outcome.
 */

import { brotliTotal, initialClosure } from './closure.js';
import type { BudgetConfig } from './config.js';
import { globToRegExp } from './glob.js';
import type { BundleManifest, ManifestChunk } from './manifest.js';

/** Which budget a result belongs to. */
export type BudgetKind = 'initial' | 'perChunk' | 'total' | 'route';

/** The outcome of one budget, or of one chunk under a per-chunk budget. */
export interface BudgetResult {
  /** The budget this result checks. */
  readonly kind: BudgetKind;
  /** What was measured, such as an entry file name or a route glob. */
  readonly subject: string;
  /** The measured brotli bytes. */
  readonly actual: number;
  /** The budget's maximum brotli bytes. */
  readonly limit: number;
  /** Whether the measurement is within the budget. */
  readonly ok: boolean;
  /** Extra context, such as which chunk was the largest. */
  readonly detail?: string;
}

/** Every result plus the overall verdict. */
export interface BudgetReport {
  /** Results in a stable order: initial, per-chunk, total, then routes. */
  readonly results: readonly BudgetResult[];
  /** Whether every budget passed. */
  readonly ok: boolean;
}

/**
 * Builds one result.
 *
 * @param kind - The budget kind.
 * @param subject - What was measured.
 * @param actual - The measured brotli bytes.
 * @param limit - The budget.
 * @param detail - Optional context.
 * @returns The result, passing when `actual` does not exceed `limit`.
 */
function result(
  kind: BudgetKind,
  subject: string,
  actual: number,
  limit: number,
  detail?: string
): BudgetResult {
  const ok = actual <= limit;
  return detail === undefined
    ? { kind, subject, actual, limit, ok }
    : { kind, subject, actual, limit, ok, detail };
}

/**
 * Checks the initial budget for each entry chunk.
 *
 * @param chunks - Every chunk.
 * @param limit - The initial budget in bytes.
 * @returns One result per entry, or one failing result when there is none.
 */
function checkInitial(
  chunks: readonly ManifestChunk[],
  limit: number
): BudgetResult[] {
  const entries = chunks.filter((chunk) => chunk.isEntry);
  if (entries.length === 0) {
    return [
      {
        kind: 'initial',
        subject: 'entry',
        actual: 0,
        limit,
        ok: false,
        detail: 'the manifest has no entry chunk',
      },
    ];
  }
  return entries.map((entry) => {
    const closure = initialClosure(chunks, entry.fileName);
    return result(
      'initial',
      entry.fileName,
      brotliTotal(closure),
      limit,
      `${String(closure.length)} files`
    );
  });
}

/**
 * Checks the per-chunk budget.
 *
 * @param chunks - Every chunk.
 * @param limit - The per-chunk budget in bytes.
 * @returns A failing result per oversized chunk, or one passing result naming
 *   the largest chunk when none is over.
 */
function checkPerChunk(
  chunks: readonly ManifestChunk[],
  limit: number
): BudgetResult[] {
  const over = chunks.filter((chunk) => chunk.brotli > limit);
  if (over.length > 0) {
    return over.map((chunk) =>
      result('perChunk', chunk.fileName, chunk.brotli, limit)
    );
  }
  const largest = chunks.reduce<ManifestChunk | undefined>(
    (best, chunk) =>
      best === undefined || chunk.brotli > best.brotli ? chunk : best,
    undefined
  );
  return [
    result(
      'perChunk',
      largest?.fileName ?? 'no chunks',
      largest?.brotli ?? 0,
      limit,
      'largest chunk'
    ),
  ];
}

/**
 * Checks one route budget.
 *
 * A route's size is the brotli bytes of a matching chunk plus its static
 * closure, minus whatever the initial load already fetched. The worst
 * matching chunk is reported. A glob that matches no chunk fails, because a
 * stale route budget would otherwise guard nothing.
 *
 * @param chunks - Every chunk.
 * @param initial - File names already loaded by every entry's closure.
 * @param glob - The route glob, matched against name and file name.
 * @param limit - The route budget in bytes.
 * @returns The route's result.
 */
function checkRoute(
  chunks: readonly ManifestChunk[],
  initial: ReadonlySet<string>,
  glob: string,
  limit: number
): BudgetResult {
  const pattern = globToRegExp(glob);
  const matches = chunks.filter(
    (chunk) => pattern.test(chunk.name) || pattern.test(chunk.fileName)
  );
  if (matches.length === 0) {
    return {
      kind: 'route',
      subject: glob,
      actual: 0,
      limit,
      ok: false,
      detail: 'matched no chunk',
    };
  }
  let worst = { fileName: '', bytes: -1 };
  for (const chunk of matches) {
    const bytes = brotliTotal(
      initialClosure(chunks, chunk.fileName).filter(
        (member) => !initial.has(member.fileName)
      )
    );
    if (bytes > worst.bytes) {
      worst = { fileName: chunk.fileName, bytes };
    }
  }
  return result('route', glob, worst.bytes, limit, worst.fileName);
}

/**
 * Checks a manifest against every budget.
 *
 * All sizes are brotli bytes. `initial` is checked per entry chunk over its
 * static-import closure, `perChunk` over each chunk on its own, `total` over
 * every chunk, and each route over its matching chunks' closures beyond the
 * initial load.
 *
 * @param manifest - The build manifest.
 * @param config - The validated budgets.
 * @returns Every result and whether all passed.
 */
export function checkBudgets(
  manifest: BundleManifest,
  config: BudgetConfig
): BudgetReport {
  const { chunks } = manifest;
  const initialFiles = new Set(
    chunks
      .filter((chunk) => chunk.isEntry)
      .flatMap((entry) =>
        initialClosure(chunks, entry.fileName).map((chunk) => chunk.fileName)
      )
  );
  const results = [
    ...checkInitial(chunks, config.initial),
    ...checkPerChunk(chunks, config.perChunk),
    result(
      'total',
      'all chunks',
      brotliTotal(chunks),
      config.total,
      `${String(chunks.length)} files`
    ),
    ...config.routes.map((route) =>
      checkRoute(chunks, initialFiles, route.glob, route.max)
    ),
  ];
  return { results, ok: results.every((entry) => entry.ok) };
}
