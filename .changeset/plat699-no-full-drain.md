---
'@webbpulse/eslint-config': minor
---

Add `webbpulse-perf/no-full-drain`, on as an error in `reactConfig`. It reports a `while`, `do...while` or `for` loop that follows a `cursor`, `next_cursor`, `nextCursor`, `nextPageToken` or `hasMore` value until it runs out, and a function that calls itself with the next cursor, whether or not a `limit` is set. Show one page with `usePagedList`, or drain on purpose with `useAllPages({ reason })` from `@webbpulse/api-client`. `baseConfig` now also turns on `eslint-comments/require-description`, so every `eslint-disable-next-line` or `eslint-disable-line` must give its reason after `--`. A consumer with a bare disable fails lint after this bump until it adds one.
