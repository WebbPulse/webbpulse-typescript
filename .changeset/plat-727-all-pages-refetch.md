---
'@webbpulse/api-client': minor
---

`useAllPages` takes the same optional `refetchInterval` and `getKey` as `usePagedList`, with `getKey` required whenever the interval is set. A tick re-reads page one only, merges it in by `getKey` and pauses while the document is hidden; the later pages already drained are not read again. `AllPagesOptions` is now a type alias over `PagedListBaseOptions`, the new `AllPagesReasonOptions` and the polling-or-static union.
