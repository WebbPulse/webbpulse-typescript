---
'@webbpulse/api-client': patch
---

Start a polled list again from page one when a tick shares no row with the rows
held, so rows that arrived in between are read instead of skipped.
