---
'@webbpulse/api-client': minor
---

`useInfiniteList` keeps reading while its sentinel stays in view when `fetchPage` resolves at once, such as with empty pages that still carry a cursor, instead of stopping after a page or two. `useListEndTrigger` takes an optional `pageCount` for the same case. `InfiniteListOptions` now declares `staleTimeMs`, `cacheTimeMs` and `auth`, with the meaning they have for `usePagedList`.
