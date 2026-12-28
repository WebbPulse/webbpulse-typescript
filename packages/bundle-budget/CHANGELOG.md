# @webbpulse/bundle-budget

## 0.1.1

### Patch Changes

- cc53382: Pick up the December 27 minor and patch dependency bumps: `@types/react` 19.3.4, `react-router-dom` 7.18.8, `vite` 8.4.4, `@sentry/browser` 11.28.0, `eslint-plugin-jsdoc` 65.8.8, `typescript-eslint` 8.76.0 and the Radix UI primitives.

## 0.1.0

### Minor Changes

- 09d1994: First release of `@webbpulse/bundle-budget` (PLAT-604): a deterministic gate on shipped JavaScript and CSS size for Vite frontends. `bundleBudgetPlugin()` writes `dist/.bundle-budget/manifest.json` during `vite build`, recording every emitted JS chunk and CSS file with its static and dynamic imports and its raw, gzip and brotli bytes measured with `node:zlib`. The `webbpulse-bundle-budget` CLI (`--config`, default `bundle-budget.json`; `--dist`, default `dist`; `--summary` to append a markdown table to `$GITHUB_STEP_SUMMARY`) checks brotli sizes against the `initial` (entry plus static-import closure), `perChunk`, `total` and optional per-route glob budgets, and exits 0 within budget, 1 on a breach and 2 on a bad or missing config or manifest. Vite is an optional peer dependency; there are no runtime dependencies.
