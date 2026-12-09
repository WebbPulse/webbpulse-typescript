import { describe, expect, it } from 'vitest';

import {
  can,
  canInOrg,
  ORG_PERMISSIONS,
  ORG_ROLES,
  ROLE_PERMISSIONS,
  type OrgPermission,
  type OrgRole,
} from './roles.js';

const PYTHON_MATRIX: Readonly<Record<OrgPermission, readonly OrgRole[]>> = {
  'org:read': ['owner', 'admin', 'billing', 'member', 'viewer'],
  'org:manage': ['owner', 'admin'],
  'org:delete': ['owner'],
  'members:read': ['owner', 'admin', 'billing', 'member', 'viewer'],
  'members:manage': ['owner', 'admin'],
  'billing:read': ['owner', 'admin', 'billing', 'member'],
  'billing:manage': ['owner', 'billing'],
  'data:read': ['owner', 'admin', 'member', 'viewer'],
  'data:write': ['owner', 'admin', 'member'],
};

describe('ROLE_PERMISSIONS', () => {
  it('matches the Python role matrix permission by permission', () => {
    for (const permission of ORG_PERMISSIONS) {
      const granted = ORG_ROLES.filter((role) =>
        ROLE_PERMISSIONS[role].has(permission)
      );
      expect(granted, permission).toEqual(PYTHON_MATRIX[permission]);
    }
  });

  it('grants no permission outside the matrix', () => {
    const known = new Set<string>(ORG_PERMISSIONS);
    for (const role of ORG_ROLES) {
      for (const permission of ROLE_PERMISSIONS[role]) {
        expect(known.has(permission)).toBe(true);
      }
    }
    expect(Object.keys(ROLE_PERMISSIONS).sort()).toEqual([...ORG_ROLES].sort());
  });
});

describe('can', () => {
  it('lets a billing member manage billing but not write data', () => {
    expect(can('billing', 'billing:manage')).toBe(true);
    expect(can('billing', 'data:write')).toBe(false);
  });

  it('keeps billing:manage and org:delete from an admin', () => {
    expect(can('admin', 'billing:manage')).toBe(false);
    expect(can('admin', 'org:delete')).toBe(false);
    expect(can('admin', 'members:manage')).toBe(true);
  });
});

describe('canInOrg', () => {
  it('follows the role in an active org', () => {
    expect(canInOrg({ role: 'member', status: 'active' }, 'data:write')).toBe(
      true
    );
  });

  it('allows reads and billing:manage but no other write in a suspended org', () => {
    const owner = { role: 'owner', status: 'suspended' } as const;
    expect(canInOrg(owner, 'data:read')).toBe(true);
    expect(canInOrg(owner, 'billing:manage')).toBe(true);
    expect(canInOrg(owner, 'data:write')).toBe(false);
    expect(canInOrg(owner, 'members:manage')).toBe(false);
  });

  it('never lets a suspended org widen a role', () => {
    expect(
      canInOrg({ role: 'viewer', status: 'suspended' }, 'billing:manage')
    ).toBe(false);
  });

  it('allows nothing in an org being deleted', () => {
    expect(canInOrg({ role: 'owner', status: 'deleting' }, 'org:read')).toBe(
      false
    );
  });
});
