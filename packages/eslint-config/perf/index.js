import { DEFAULT_REQUEST_CALLEES, DEFAULT_WRITE_CALLEES } from './analysis.js';
import { noFetchInEffect } from './rules/no-fetch-in-effect.js';
import { noFullDrain } from './rules/no-full-drain.js';
import { noIntervalPolling } from './rules/no-interval-polling.js';
import { noLengthAsTotal } from './rules/no-length-as-total.js';
import { noSerialPagination } from './rules/no-serial-pagination.js';
import { preferParallelReads } from './rules/prefer-parallel-reads.js';

export { DEFAULT_REQUEST_CALLEES, DEFAULT_WRITE_CALLEES };

/**
 * The namespace the plugin registers under.
 *
 * @type {'webbpulse-perf'}
 */
export const PERF_PLUGIN_NAME = 'webbpulse-perf';

/**
 * The `webbpulse-perf` rules, by name.
 */
export const perfRules = {
  'no-fetch-in-effect': noFetchInEffect,
  'no-full-drain': noFullDrain,
  'no-interval-polling': noIntervalPolling,
  'no-length-as-total': noLengthAsTotal,
  'no-serial-pagination': noSerialPagination,
  'prefer-parallel-reads': preferParallelReads,
};

/**
 * The `webbpulse-perf` plugin: lint rules for request waterfalls and hand
 * rolled polling in frontend code.
 *
 * @type {import('eslint').ESLint.Plugin}
 */
export const perfPlugin = {
  meta: { name: '@webbpulse/eslint-config/perf' },
  rules: perfRules,
};

/**
 * The rules that only report on request and stay off in every preset until
 * their sweeps are clean (PLAT-726). A product opts in with `warn`.
 *
 * @type {ReadonlySet<string>}
 */
export const PERF_REPORT_ONLY_RULES = new Set(['no-length-as-total']);

/**
 * Every `webbpulse-perf` rule as the React preset applies it: `error`, except
 * the report-only rules, which are `off`.
 *
 * @type {import('eslint').Linter.RulesRecord}
 */
export const PERF_RULES = Object.fromEntries(
  Object.keys(perfRules).map((rule) => [
    `${PERF_PLUGIN_NAME}/${rule}`,
    PERF_REPORT_ONLY_RULES.has(rule) ? 'off' : 'error',
  ])
);

export default perfPlugin;
