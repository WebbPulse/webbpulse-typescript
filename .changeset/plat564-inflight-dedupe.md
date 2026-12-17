---
'@webbpulse/api-client': minor
---

`shareReads` now merges GETs in flight for the same URL, credentials mode and headers even when they carry different `If-None-Match` or `If-Modified-Since` values, so polled queries under different keys reading one URL send one request. A 200 answers every caller; a 304 answers only callers that sent the same validators, and the rest read again together. Different bearer tokens still never share.
