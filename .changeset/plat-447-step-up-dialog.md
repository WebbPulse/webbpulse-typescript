---
'@webbpulse/auth': minor
---

Add `useStepUpDialog` to `@webbpulse/auth/react`: the headless state of a step-up dialog around a `useStepUp()` gate. It holds the selected typed factor, remembered in `localStorage` when given a `rememberFactorKey`, the last failure as an `AuthErrorCode` and a message, and the lockout after a `rate-limited` refusal as `lockedUntil`.
