---
'@webbpulse/billing': patch
---

Document what billing needs, which 0.2.0 did not say. It depends on `@webbpulse/api-client` ^0.28.0 and `@webbpulse/tenancy` ^0.2.7; a product on an older api-client gets a second copy, with its own polled-query cache, so move to those versions alongside billing. `useBilling`, `CheckoutButton`, `ManageBillingButton` and `BillingStatusBanner` must render inside `OrgProvider` from `@webbpulse/tenancy/react`, and throw outside one.
