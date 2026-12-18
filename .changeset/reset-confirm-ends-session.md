---
'@webbpulse/auth': patch
---

A signed-in `confirmPasswordReset` now fires `onSessionEnded` with reason `logged-out`, as `logout` does, so products clear the caches `onBoot` seeded for the revoked session. A signed-out reset still fires nothing (PLAT-812).
