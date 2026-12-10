# @webbpulse/tenancy

## 0.2.4

### Patch Changes

- Updated dependencies [510a5da]
  - @webbpulse/api-client@0.26.0

## 0.2.3

### Patch Changes

- 0d9c15c: Lock `SUSPENDED_ORG_PERMISSIONS` and `canInOrg` to `webbpulse.tenancy.core` 0.125.0 with a parity test over every role, status and permission.

## 0.2.2

### Patch Changes

- 0f4ed2a: Bind the role-matrix parity test to `webbpulse.tenancy.core` from webbpulse v0.123.0, with a script that regenerates the fixture from any webbpulse-python tag. No runtime change.

## 0.2.1

### Patch Changes

- Updated dependencies [93193f0]
  - @webbpulse/api-client@0.25.0

## 0.2.0

### Minor Changes

- 2402954: Org deletion (PLAT-315): the public `ERASURE_COMMITMENT`, the `OrgDeletionReceipt` type with its boundary validator `parseOrgDeletionReceipt`, `deleteOrg(client, orgId)` for `DELETE /orgs/{org_id}`, and `DeleteOrgDialog` in `@webbpulse/tenancy/react`, which renders only for `org:delete`, requires typing the org slug, states the commitment and then shows the receipt.

## 0.1.0

### Minor Changes

- 7ef2186: First release of `@webbpulse/tenancy` (PLAT-245): the shared org role and permission matrix (`ROLE_PERMISSIONS`, `can`, `canInOrg`), the `OrgId` brand, a validated `GET /me/orgs` reader (`fetchMyOrgs`, `parseOrgSummary`, `TenancyResponseError`, `isOrgNotFound`), and React bindings in `@webbpulse/tenancy/react`: `OrgProvider`, `useOrg`, `useRole`, `usePermission`, `useOrgClient`, `RequirePermission` and `OrgSwitcher`.
