---
'@webbpulse/api-client': minor
---

Fold read sharing, rate limit waits and API Gateway denial mapping into `createApiClient` (PLAT-163), all inside its one retry loop. `shareReads: { freshMs }` coalesces identical in-flight GETs, reuses a successful answer for `freshMs` and empties on any write, with `clearSharedReads()` for tests and sign out. `rateLimit: { maxWaitMs, retries, pauseAll?, replayUnsafe?, passThroughCodes?, baseWaitMs? }` waits out a 429 using `Retry-After`, `RateLimit-Reset`, `X-RateLimit-Reset` or the `RateLimit` field's `t=`, passing `TOO_MANY_ATTEMPTS` lockouts straight through. `treatGatewayDenialAsUnauthorized` turns an authorizer's bare `{"message":"Forbidden"}` 403 on a bearer request into a `GatewayDenialError` with status 401, so the refresh and replay run. All three are off by default; with `rateLimit` unset a 429 is handled exactly as before. `retryAfterMaxMs` is deprecated in favour of `rateLimit`.
