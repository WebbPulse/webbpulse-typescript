---
'@webbpulse/auth': minor
'@webbpulse/api-client': minor
---

**Breaking:** every access token must be a JWT with a non-empty string `sub`. A sign-in or page load answered with a token that names no account is refused: the client is signed out with the new reason `account-unknown`. Before upgrading, confirm that your backend's tokens carry `sub`, and replace made-up tokens such as `'token'` in tests with the new `stubAccessToken()` from `@webbpulse/auth/testing`.

Keep an auth client tied to one account. A refresh that answers with a different account's token ends the session with the new reason `account-changed` in every tab tied to the earlier account, and the token is not used. `AuthClient.getAccountId()` names the account. An API client given that auth client rejects a request with `AccountChangedError` instead of sending, retrying or replaying it after the account it was sent under has changed, and no longer calls `onUnauthorized` for it. A step-up answered after its session ended is dropped. Applications should clear their data and reload when `onSessionEnded` reports `account-changed`. Take both packages together.
