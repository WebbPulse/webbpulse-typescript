---
'@webbpulse/api-client': minor
---

`useInfiniteList` keeps its `total` and `totalIsLowerBound` when it mounts from the shared cache: page one's count is now stored in the `PagedListSnapshot` beside the rows. `CursorPage` takes the same two optional fields, so `prefetchPagedList` can warm them. `retry` now repeats a failed background re-read of a cached list, with its rows kept on screen, instead of doing nothing on a complete list.
