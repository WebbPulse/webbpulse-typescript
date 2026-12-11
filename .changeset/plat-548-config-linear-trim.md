---
'@webbpulse/config': patch
---

Trim trailing slashes from URLs and path prefixes in linear time. A value with a long run of slashes no longer makes `ConfigReader.url` or `loadAppConfig` slow.
