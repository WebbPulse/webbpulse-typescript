---
'@webbpulse/billing': minor
---

Let the billing helpers, hooks and buttons take an API path prefix. `billingPath`, `fetchBillingSummary`, `createCheckoutSession` and `createPortalSession` accept an optional `basePath` (default `''`), and the new `BillingProvider` from `@webbpulse/billing/react` sets it for `useBilling`, `CheckoutButton`, `ManageBillingButton` and `BillingStatusBanner`, so a product that serves `/v1/orgs/{org_id}/billing` no longer forks them.
