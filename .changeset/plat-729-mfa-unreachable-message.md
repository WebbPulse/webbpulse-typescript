---
'@webbpulse/auth': patch
---

A TOTP or recovery-code call that fails on the network or times out now resolves to `request-failed` with "Could not reach the server. Check your connection and try again." instead of the api-client's message, which named the URL. `useTotpPanel` accepts `messages.requestFailed` to replace that sentence.
