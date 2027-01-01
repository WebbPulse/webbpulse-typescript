# @webbpulse/tenancy

The org half of the shared multi-tenant interface (PLAT-241): the current org,
switching between the signed-in user's orgs, and rendering gated on
permissions. The core is framework free; the React bindings live in
`@webbpulse/tenancy/react`, with React as an optional peer.

## Installing

`@webbpulse/api-client` is a peer dependency, accepted from 0.27.0 up to the
next major, so install it alongside this package:

```bash
npm install @webbpulse/tenancy @webbpulse/api-client
```

A peer keeps one copy of api-client in the app, so `ApiError` checks and the
client `OrgProvider` hands out are the app's own, whichever api-client minor
the app is on.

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
suspension; every other permission reads as refused. The API is a little wider:
it also accepts a `POST` whose declared permissions are all ones the role keeps
while suspended, such as a query route, and any route marked
`allow_when_suspended`, such as revoking a leaked credential. It refuses the
remaining writes with 402 `billing_lapsed` when a lapsed subscription caused the
suspension, and with 403 `org_suspended` for an abuse or operator suspension, so
a frontend that branches on the code sends the first to billing. An org being
deleted allows nothing.

## The org list

`fetchMyOrgs(client)` reads `GET /me/orgs` and validates every entry with
`parseOrgSummary`, which maps the snake case wire shape to `OrgSummary` and
throws `TenancyResponseError` for anything outside the contract. `parseOrgId`
and `isOrgId` brand a ULID as an `OrgId`. Pass `{ path }` when the product serves
the list elsewhere; `OrgProvider` takes the same `path`.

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
unstyled select, marked `data-org-switcher`, whose text is set by `label` and
`createOrgLabel`. `useRole()` returns the user's role in the current org, for
display; gate on `usePermission`.

## Org deletion

`ERASURE_COMMITMENT` is the public promise every product shows before an org
is deleted, word for word: "Deleted org data is permanently unrecoverable
within 30 days of deletion." Do not reword it per product.

`deleteOrg(client, orgId)` sends `DELETE /orgs/{org_id}`, which needs
`org:delete`, and validates the body with `parseOrgDeletionReceipt`. The
receipt maps the snake case wire shape to `OrgDeletionReceipt`: `orgId`,
`shreddedAt` (when the org's key was shredded) and `unrecoverableBy` (when the
data is gone everywhere), both ISO 8601 strings. A body outside the contract
throws `TenancyResponseError`.

```tsx
import { DeleteOrgDialog, useOrg } from '@webbpulse/tenancy/react';

const { org, refresh } = useOrg();

<Modal>
  <DeleteOrgDialog org={org} onDeleted={(receipt) => audit(receipt)} />
  <button onClick={refresh}>Done</button>
</Modal>;
```

`DeleteOrgDialog` renders nothing unless the user holds `org:delete` in the
org, so an org already being deleted shows nothing either. It states
`ERASURE_COMMITMENT`, enables its delete button only once the user types the
org's slug exactly, and after deletion shows the receipt in place of the form
and calls `onDeleted`. It does not refresh the org list itself, so the receipt
stays on screen until the product calls `useOrg().refresh()`. It is unstyled
and marked `data-delete-org-dialog` with a `data-phase` of `confirming`,
`deleting`, `failed` or `deleted`. Every string has a default that can be
overridden: `title`, `confirmPrompt(slug)`, `confirmInputLabel`,
`deleteLabel`, `deletingLabel`, `errorMessage`, and `renderReceipt(receipt)`.
