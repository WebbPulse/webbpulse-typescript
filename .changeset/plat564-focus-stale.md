---
'@webbpulse/api-client': minor
---

`usePolledQuery` refetches on focus, visibility, reconnect and the first activity after idle only when the key's data is older than `staleTimeMs` (default `intervalMs`, 30 seconds at the default interval), was invalidated, or the last attempt failed. `refetchOnFocus`, `refetchOnVisible` and the new `refetchOnReconnect` take `'always'` to read on every trigger as before. Several queries on one key now share a single follow-up read after an invalidation during a read.
