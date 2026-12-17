---
'@webbpulse/auth': minor
---

`usePasskeySignInButton` takes `enabled`, defaulting to true. Pass false on a host that must not offer passkeys, such as a desktop shell: the hook reports `offered: false`, asks the probe nothing, never arms conditional mediation, and `signIn` resolves without starting a ceremony. Turning it back on behaves like a fresh mount.
