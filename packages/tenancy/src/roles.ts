/**
 * The shared org role model: the five roles, the nine permissions, and the
 * matrix between them. Mirrors `webbpulse.tenancy.core.ROLE_PERMISSIONS`
 * exactly, so a control the browser shows is a call the API accepts.
 */

/** Every org role, most privileged first. */
export const ORG_ROLES = [
  'owner',
  'admin',
  'billing',
  'member',
  'viewer',
] as const;

/** A member's role in one org. */
export type OrgRole = (typeof ORG_ROLES)[number];

/** Every org permission, in the order the interface document lists them. */
export const ORG_PERMISSIONS = [
  'org:read',
  'org:manage',
  'org:delete',
  'members:read',
  'members:manage',
  'billing:read',
  'billing:manage',
  'data:read',
  'data:write',
] as const;

/** One thing a member may do in an org. Gate on these, never on role names. */
export type OrgPermission = (typeof ORG_PERMISSIONS)[number];

/** Every org lifecycle status. */
export const ORG_STATUSES = [
  'pending',
  'active',
  'suspended',
  'deleting',
  'deleted',
] as const;

/** Where an org is in its lifecycle. */
export type OrgStatus = (typeof ORG_STATUSES)[number];

/**
 * The permissions a member keeps while their org is suspended: the reads, plus
 * `billing:manage` so an owner or billing member can pay to lift the
 * suspension. The API still lets through a `POST` whose declared permissions
 * are all in this set, such as a query route, and a route marked
 * `allow_when_suspended`, such as revoking a leaked credential. It refuses any
 * other write with 402 `billing_lapsed` when the org was suspended for a lapsed
 * subscription, and with 403 `org_suspended` for an abuse or operator
 * suspension.
 */
export const SUSPENDED_ORG_PERMISSIONS: ReadonlySet<OrgPermission> =
  new Set<OrgPermission>([
    'org:read',
    'members:read',
    'billing:read',
    'billing:manage',
    'data:read',
  ]);

/**
 * Builds a read-only permission set.
 *
 * @param permissions - The permissions the set holds.
 * @returns The set, typed so callers cannot add or remove members.
 */
function permissionSet(
  permissions: readonly OrgPermission[]
): ReadonlySet<OrgPermission> {
  return new Set<OrgPermission>(permissions);
}

/** Which permissions each role holds. Section 7 of the interface document. */
export const ROLE_PERMISSIONS: Readonly<
  Record<OrgRole, ReadonlySet<OrgPermission>>
> = Object.freeze({
  owner: permissionSet(ORG_PERMISSIONS),
  admin: permissionSet(
    ORG_PERMISSIONS.filter(
      (permission) =>
        permission !== 'org:delete' && permission !== 'billing:manage'
    )
  ),
  billing: permissionSet([
    'org:read',
    'members:read',
    'billing:read',
    'billing:manage',
  ]),
  member: permissionSet([
    'org:read',
    'members:read',
    'billing:read',
    'data:read',
    'data:write',
  ]),
  viewer: permissionSet(['org:read', 'members:read', 'data:read']),
});

/**
 * Whether a role holds a permission, regardless of the org's status.
 *
 * @param role - The member's role.
 * @param permission - The permission to check.
 * @returns True when the role's matrix row includes the permission.
 */
export function can(role: OrgRole, permission: OrgPermission): boolean {
  return ROLE_PERMISSIONS[role].has(permission);
}

/**
 * Whether a member may do something in an org right now: the role must hold
 * the permission, a suspended org narrows it to {@link SUSPENDED_ORG_PERMISSIONS},
 * and an org being deleted allows nothing.
 *
 * @param org - The member's role and the org's status.
 * @param permission - The permission to check.
 * @returns True when the API would accept a call that needs the permission.
 */
export function canInOrg(
  org: { readonly role: OrgRole; readonly status: OrgStatus },
  permission: OrgPermission
): boolean {
  if (!can(org.role, permission)) {
    return false;
  }
  switch (org.status) {
    case 'pending':
    case 'active':
      return true;
    case 'suspended':
      return SUSPENDED_ORG_PERMISSIONS.has(permission);
    case 'deleting':
    case 'deleted':
      return false;
  }
}

/**
 * Narrows an unknown value to an {@link OrgRole}.
 *
 * @param value - The value to check.
 * @returns True when the value is one of the five role names.
 */
export function isOrgRole(value: unknown): value is OrgRole {
  return ORG_ROLES.some((role) => role === value);
}

/**
 * Narrows an unknown value to an {@link OrgStatus}.
 *
 * @param value - The value to check.
 * @returns True when the value is one of the lifecycle statuses.
 */
export function isOrgStatus(value: unknown): value is OrgStatus {
  return ORG_STATUSES.some((status) => status === value);
}

/**
 * Narrows an unknown value to an {@link OrgPermission}.
 *
 * @param value - The value to check.
 * @returns True when the value is one of the nine permissions.
 */
export function isOrgPermission(value: unknown): value is OrgPermission {
  return ORG_PERMISSIONS.some((permission) => permission === value);
}
