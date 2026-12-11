---
'@webbpulse/auth': minor
---

Add the `@webbpulse/auth/testing` entry point. `createStubAuthClient(session)` returns a real `AuthClient` fixed signed in with a user, signed out or loading, which `AuthProvider` and the `@webbpulse/auth/react-router` guards read with no module mock, and `createAuthWrapper(client)` renders it in a provider without the silent refresh. Nothing in it imports a test runner.
