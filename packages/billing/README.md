# @webbpulse/billing

The billing half of the shared multi-tenant interface (PLAT-241): an org's
plan, subscription state and usage, and the buttons that send a user to Stripe
Checkout or the customer portal. The core is framework free; the React
components live in `@webbpulse/billing/react` and render inside `OrgProvider`
from `@webbpulse/tenancy/react`.

## Installing

`@webbpulse/api-client` (from 0.27.0) and `@webbpulse/tenancy` (from 0.2.5) are
peer dependencies, accepted up to the next major, so install them alongside
this package:

```bash
npm install @webbpulse/billing @webbpulse/tenancy @webbpulse/api-client
```

React (18 or 19) is an optional peer that only `/react` needs.

Peers keep one copy of each in the app. The components read the org from
tenancy's `OrgProvider` context, which a nested second copy of tenancy would
not share.

## The summary

`fetchBillingSummary(client, orgId)` reads `GET /orgs/{org_id}/billing` and
validates the body with `parseBillingSummary`, which throws
`BillingResponseError` on anything outside the contract.
`billingDisplayState(summary)` reduces it to one of `free`, `comp`,
`trialing`, `active`, `grace`, `lapsed` or `none`.

A Free plan has no subscription: the plan carries `isFree: true` (wire
`is_free`), `status` is `null`, and the display state is `free`, never
`lapsed`. Its limits come from the plan like any other.

`parsePlanView` validates one plan, for a product that serves its own plan list.
`usageLimitState(usage)` answers `unlimited`, `within`, `reached` or `over`.

## Path prefix

A product that mounts its org routes under a prefix, such as Flagvane's
`/v1/orgs/{org_id}/billing`, passes `{ basePath: '/v1' }` to
`billingPath`, `fetchBillingSummary`, `createCheckoutSession` and
`createPortalSession`, or wraps its billing tree in
`<BillingProvider basePath="/v1">` so `useBilling`, `CheckoutButton`,
`ManageBillingButton` and `BillingStatusBanner` use it. The default is `''`.
The prefix lives here rather than on the `OrgProvider` client because that
client also serves the org list and deletion, which may sit elsewhere.

## Components

```tsx
import {
  BillingStatusBanner,
  PlanPicker,
  UsageMeters,
  useBilling,
} from '@webbpulse/billing/react';

function Billing({ orgId, plans }) {
  const { summary } = useBilling(orgId);
  if (summary === undefined) return null;
  return (
    <>
      <BillingStatusBanner
        summary={summary}
        orgId={orgId}
        upgradeLookupKey="team_monthly"
      />
      <PlanPicker
        plans={plans}
        current={summary.plan?.lookupKey}
        orgId={orgId}
      />
      <UsageMeters usage={summary.usage} limits={summary.plan?.limits} />
    </>
  );
}
```

- `BillingStatusBanner` is an alert in grace and lapsed, with a
  `ManageBillingButton`, and a status otherwise. The free and none states
  offer an upgrade through Checkout when `upgradeLookupKey` is set. An active
  subscription renders nothing.
- `PlanPicker` marks the current plan and offers a `CheckoutButton` for every
  other paid plan when given `orgId`. A free plan, or any plan without `orgId`,
  calls `onSelect` instead.
- `UsageMeters` renders a `role="meter"` per metered line; a hard limit
  reached or passed is an alert.
- `CheckoutButton` and `ManageBillingButton` render only for a user holding
  `billing:manage` in the org (owner and billing roles), and redirect with
  `location.assign` unless given `redirect`.

Every string is neutral and overridable through `messages`; nothing is styled.
Style through `className` and the `data-*` attributes.
