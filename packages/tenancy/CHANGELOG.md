# @webbpulse/tenancy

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
