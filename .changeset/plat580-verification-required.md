---
'@webbpulse/auth': minor
---

`EMAIL_VERIFICATION_REQUIRED` joins `AUTH_ERROR_CODES`, so `getAuthErrorCode` names the identity service's 403 on register and sign-in while an address awaits verification instead of returning `undefined` (PLAT-580).
