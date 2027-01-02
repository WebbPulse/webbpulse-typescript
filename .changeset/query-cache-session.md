---
'@webbpulse/api-client': minor
---

Add `createQueryCacheSession`, a query cache store tied to the current session. Reads and writes check the session in their own transaction, and beginning a session keeps only that owner's namespaces.
