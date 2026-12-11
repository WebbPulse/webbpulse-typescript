---
'@webbpulse/auth': minor
---

`AuthProvider` now clears `@webbpulse/api-client`'s polled query cache and shared reads whenever the signed-in identity changes: on a sign-out, and on a sign-in as a different subject (the access token's `sub` claim). It clears inside the client's state notification, before the new identity renders, so a second person signing in on the same tab never sees the first person's cached data. The first sign-in of a page load, a token refresh for the same subject and an offline hold clear nothing, so a persisted cache keeps working. Applications that clear the cache by hand on sign-out can drop that call; keeping it is harmless.
