---
'@webbpulse/auth': minor
---

Keep the session when the refresh endpoint answers 429 or 503. The refresh runs again after `Retry-After`, no other refresh is sent meanwhile, and a held token is still dropped at its expiry. On a page load the status stays `loading` for the whole wait, and the new `retryAt` in the auth state says when the next try runs. That wait can last up to an hour, so an application that shows a spinner or hides its sign-in page while `loading` needs a view for `retryAt` that offers a way to sign in. Signing in by hand ends the wait. A 401 ends the session as before. Code that builds an `AuthState` by hand needs the new `retryAt: null` field. A product needs webbpulse-python 0.265.0 or later running in production before it takes this version.
