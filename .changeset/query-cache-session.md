---
'@webbpulse/api-client': minor
---

Add `beginQueryCacheSession` and `createQueryCacheSessionStore`, which tie the saved query cache to one sign-in. Only an explicit begin, given that sign-in's own id, makes a session current and deletes the namespaces it does not keep. The store reads, writes and deletes only while its session is current, checked in the same transaction. Existing stores work as before.
