---
'@webbpulse/api-client': minor
---

`@webbpulse/api-client/react` adds `usePagedList`, a cursor paged list that draws page one as soon as it resolves and reads each later page only when `fetchNext` is called, and `useAllPages`, the one shared way to drain every page. `useAllPages` requires a `reason` from the closed `FullFetchReason` union (`export`, `bulk-edit`, `client-side-aggregate`, `completeness-critical`), so a full fetch is an explicit, reviewable opt-in. Both reload from page one when their `queryKey` changes or is invalidated. New types: `CursorPage`, `PageFetcher`, `PageFetchContext`, `PagedListOptions`, `PagedListResult`, `AllPagesOptions`, `AllPagesResult` and `FullFetchReason`.
