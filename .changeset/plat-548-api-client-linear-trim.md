---
'@webbpulse/api-client': patch
---

Trim trailing slashes from the base URL in linear time. A base URL with a long run of slashes no longer makes `ApiClient` or `joinUrl` slow.
