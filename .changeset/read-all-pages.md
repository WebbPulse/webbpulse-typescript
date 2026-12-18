---
'@webbpulse/api-client': minor
---

Adds `readAllPages({ reason, fetchPage, signal?, maxPages?, getKey? })` to the core entry: a framework-free full drain for exports and other reads that run outside a hook, sharing the loop `useAllPages` uses and the closed `FullFetchReason` set. It stops at a repeated cursor, aborts on `signal`, and rejects with the new `PageLimitError`, carrying what was read, when pages are left past `maxPages`. The core entry also exports `CursorPage`, `PageFetcher`, `PageFetchContext` and `FullFetchReason`.
