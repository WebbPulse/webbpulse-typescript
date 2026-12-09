# @webbpulse/tenancy

## 0.1.0

### Minor Changes

- 7ef2186: First release of `@webbpulse/tenancy` (PLAT-245): the shared org role and permission matrix (`ROLE_PERMISSIONS`, `can`, `canInOrg`), the `OrgId` brand, a validated `GET /me/orgs` reader (`fetchMyOrgs`, `parseOrgSummary`, `TenancyResponseError`, `isOrgNotFound`), and React bindings in `@webbpulse/tenancy/react`: `OrgProvider`, `useOrg`, `useRole`, `usePermission`, `useOrgClient`, `RequirePermission` and `OrgSwitcher`.
