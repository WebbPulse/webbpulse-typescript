---
'@webbpulse/api-client': minor
---

`onUnauthorized` now fires at most once per request, with the final outcome (PLAT-320). A 401 or `GatewayDenialError` that the refresh and replay recover from is no longer reported, so a handler that checks `isGatewayDenial(error)` no longer sends the page to the gate's sign-in on an ordinary expired token. A refusal that survives the replay is reported once with the replay's error; the original error is reported once when no replay happens (no `auth`, `refresh()` returned null, `skipAuthRetry`, or an aborted call). This changes plain 401s too: a recovered 401 used to call `onUnauthorized`, and a 401 that survived the replay used to call it twice.
