---
'@webbpulse/auth': minor
---

The startup refresh honours an embedded `user`, skipping `loadUser` when `parseUser` accepts it, and a new `bootData` option built by `receiveBootData({ parse, onBoot, onError })` hands a token response's schema-validated `boot` field to the product on the startup refresh, login, MFA completion, sign-up and handoff exchange.
