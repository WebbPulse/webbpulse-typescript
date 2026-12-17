---
'@webbpulse/api-client': minor
---

`useLoadState`, from `@webbpulse/api-client/react`, turns a query's state into a discriminated union of `idle-pending`, `loading`, `error`, `empty` and `ready`, with `data` narrowed in the `ready` branch. A pending load reads `idle-pending` for the first `delayMs` (default `DEFAULT_LOAD_STATE_DELAY_MS`, 150 ms) and `loading` after it, so fast loads never flash. Placeholder data counts as loading. It accepts a TanStack Query result or the same flags by hand, a `usePolledQuery` result, or a `usePagedList` or `useAllPages` result, and renders nothing itself.
