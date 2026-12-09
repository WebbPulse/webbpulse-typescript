# @webbpulse/tenancy

The org half of the shared multi-tenant interface (PLAT-241): the current org,
switching between the signed-in user's orgs, and rendering gated on
permissions. The core is framework free; the React bindings live in
`@webbpulse/tenancy/react`, with React as an optional peer.

## Roles and permissions

Five roles (`owner`, `admin`, `billing`, `member`, `viewer`) map onto nine
permissions through `ROLE_PERMISSIONS`, which mirrors
`webbpulse.tenancy.core.ROLE_PERMISSIONS` exactly. Gate on permissions, never
on role names: a product that checks `role === 'admin'` breaks the day the
matrix changes.

```ts
import { can, canInOrg } from '@webbpulse/tenancy';

can('billing', 'billing:manage');
canInOrg({ role: 'owner', status: 'suspended' }, 'data:write');
```

`canInOrg` also applies the org's status. A suspended org keeps its reads and
`billing:manage`, so an owner or billing member can pay to lift the
suspension; every other write is refused, as the API refuses it with
`org_suspended`. An org being deleted allows nothing.

## The org list

`fetchMyOrgs(client)` reads `GET /me/orgs` and validates every entry with
`parseOrgSummary`, which maps the snake case wire shape to `OrgSummary` and
throws `TenancyResponseError` for anything outside the contract. `parseOrgId`
and `isOrgId` brand a ULID as an `OrgId`.

## React

```tsx
import {
  OrgProvider,
  OrgSwitcher,
  RequirePermission,
  useOrg,
  usePermission,
} from '@webbpulse/tenancy/react';

<OrgProvider
  client={client}
  loading={<Spinner />}
  empty={<CreateFirstOrg />}
  renderError={(error, retry) => <Retry onRetry={retry} />}
>
  <OrgSwitcher onCreateOrg={openCreateDialog} />
  <RequirePermission permission="members:manage" fallback={null}>
    <InviteButton />
  </RequirePermission>
</OrgProvider>;
```

`OrgProvider` remembers the last org in `localStorage` (`storageKey`, default
`webbpulse.tenancy.org`) and falls back to the first org the user can still
use. Its children render only once an org is current, so `useOrg()` always has
one. When an org-scoped call answers 404 (`isOrgNotFound(error)`), call
`useOrg().refresh()`: the org the user lost access to drops out and the next
one becomes current.

`usePermission(permission, orgId?)` checks the current org, or another of the
user's orgs by id. `useOrgClient()` returns the provider's API client, which
`@webbpulse/billing` uses for its org-scoped calls. `OrgSwitcher` is an
unstyled select, marked `data-org-switcher`.
