/**
 * The shared tenancy contract for WebbPulse frontends: org ids, the org list,
 * the role and permission matrix, and org deletion. Framework free; the React bindings live
 * in `@webbpulse/tenancy/react`.
 */

export {
  can,
  canInOrg,
  isOrgPermission,
  isOrgRole,
  isOrgStatus,
  ORG_PERMISSIONS,
  ORG_ROLES,
  ORG_STATUSES,
  ROLE_PERMISSIONS,
  SUSPENDED_ORG_PERMISSIONS,
  type OrgPermission,
  type OrgRole,
  type OrgStatus,
} from './roles.js';
export {
  fetchMyOrgs,
  isOrgId,
  isOrgNotFound,
  MY_ORGS_PATH,
  parseOrgId,
  parseOrgSummaries,
  parseOrgSummary,
  TenancyResponseError,
  type OrgId,
  type OrgSummary,
} from './orgs.js';
export {
  deleteOrg,
  ERASURE_COMMITMENT,
  parseOrgDeletionReceipt,
  type OrgDeletionReceipt,
} from './deletion.js';
