---
'@webbpulse/auth': minor
---

`@webbpulse/auth/testing` adds fetch-driven helpers, so products can drop their
hand-rolled copies: `stubAuthClient` (a real `AuthClient` over a stubbed
`fetch`, typed by user), `signedInAuthClient`, `stubAuthenticator` (a WebAuthn
adapter recording its calls in `createCalls` and `getCalls`), `mockFetch` (a
route-table `fetch` that records every request and fails clearly on an unknown
route), and the `jsonResponse`, `tokenResponse`, `unauthorizedResponse` and
`errorResponse` builders. `createAuthWrapper` takes an `initializeOnMount`
option for a fetch-driven client. The entry still imports no test runner,
testing library or router.
