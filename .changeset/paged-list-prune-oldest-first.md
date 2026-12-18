---
'@webbpulse/api-client': minor
---

A `usePagedList` or `useAllPages` refetch tick now drops rows it can tell were deleted: a held row page one no longer lists, within the span page one covers. A new `order: 'oldest-first'` option makes each tick re-read the last page read, replacing rows in place, dropping deleted ones and appending new rows at the bottom, with `hasMore` turning true once that page fills. A drain keeps its last complete rows on screen while it reads a page the tail grew. Adds the `PagedListOrder` type, and `PagedListSnapshot` gains an optional `tailCursor`.
