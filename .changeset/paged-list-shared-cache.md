---
'@webbpulse/api-client': minor
---

`usePagedList` and `useAllPages` keep their rows in the shared polled query cache under `queryKey`, so a list mounted again draws the pages it held at once and re-reads them in the background once they are older than the new `staleTimeMs` option. Adds `cacheTimeMs` and `auth` options, `prefetchPagedList` to warm page one, the `PagedListSnapshot` and `PrefetchPagedListOptions` types, and the cache primitives `isPolledQueryStale` and `retainPolledQuery`.
