---
'@webbpulse/eslint-config': minor
---

Add the report-only `webbpulse-perf/no-length-as-total` rule. It reports JSX that renders the `.length` of a `usePagedList`, `useAllPages` or `useInfiniteList` result as a total, beside wording such as "results" or "of", or in a `total` or `count` prop, and points to `formatCount` or `<Count>` from `@webbpulse/api-client`. It is off in every preset; opt in with `'webbpulse-perf/no-length-as-total': 'warn'` for sweeps. `PERF_RULES` now sets report-only rules to `off`, and `PERF_REPORT_ONLY_RULES` lists them.
