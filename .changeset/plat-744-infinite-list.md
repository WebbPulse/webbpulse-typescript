---
'@webbpulse/api-client': minor
---

Adds infinite scrolling and an "N+" count. `parsePagedResponse` and `pagedResponseParser` validate the WebbPulse paged body (`items`, `next_cursor`, `total`, `total_is_lower_bound`, the last two optional). `useInfiniteList`, from `/react`, builds on `usePagedList`: it reads the next page when a sentinel's callback ref comes into view or a virtualiser's `onRangeChange` nears the end, keeps one request in flight, aborts on unmount or key change, stops on an error until `retry()`, and keeps page one's `total` when later pages report null. `formatCount` and the unstyled `<Count>` show `N+` for a lower bound, `N` for an exact total, and the loaded count, with a "+" while more pages remain, when there is no total.
