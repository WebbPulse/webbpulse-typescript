---
'@webbpulse/tenancy': patch
---

The `SUSPENDED_ORG_PERMISSIONS` TSDoc and the README describe the API's suspended-org behaviour since webbpulse 0.154.0 and 0.155.0: read-only `POST` routes and `allow_when_suspended` routes still pass, and a billing suspension refuses writes with 402 `billing_lapsed` rather than 403 `org_suspended` (PLAT-582).
