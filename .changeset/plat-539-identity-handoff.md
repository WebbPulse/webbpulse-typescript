---
'@webbpulse/auth': minor
---

Add `identityHandOff` and `useIdentityHandOff` to `@webbpulse/auth/react-router`. They read the identity hand-off a sign-in URL carries, `?returnTo=` on an allowed identity path plus `prompt=login`, under the same open-redirect rules as `RequireGuest`, so a sign-in page can send the browser back after a fresh sign-in without its own copy of the parsing. `useRequireGuest` now reads the hand-off through the same function, with no change in behaviour.
