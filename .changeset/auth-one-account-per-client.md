---
'@webbpulse/auth': minor
'@webbpulse/api-client': minor
---

Keep an auth client tied to one account. A refresh that answers with a different account's token ends the session with the new reason `account-changed` in every tab tied to the earlier account, and the token is not used. `AuthClient.getAccountId()` names the account. An API client given that auth client rejects a request with `AccountChangedError` instead of sending, retrying or replaying it after the account it was made under has changed. Applications should clear their data and reload when `onSessionEnded` reports `account-changed`. Take both packages together.
