import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  isOrgId,
  parseOrgId,
  parseOrgSummaries,
  TenancyResponseError,
  type OrgSummary,
} from './orgs.js';
import {
  can,
  canInOrg,
  ORG_PERMISSIONS,
  ORG_ROLES,
  ORG_STATUSES,
  SUSPENDED_ORG_PERMISSIONS,
} from './roles.js';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

const orgId: fc.Arbitrary<string> = fc
  .array(fc.constantFrom(...CROCKFORD), { minLength: 26, maxLength: 26 })
  .map((characters) => characters.join(''));

const role = fc.constantFrom(...ORG_ROLES);

const status = fc.constantFrom(...ORG_STATUSES);

const permission = fc.constantFrom(...ORG_PERMISSIONS);

const orgSummary: fc.Arbitrary<OrgSummary> = fc.record({
  orgId: orgId.map(parseOrgId),
  slug: fc.string({ unit: 'grapheme' }),
  name: fc.string({ unit: 'grapheme' }),
  status,
  role,
});

/**
 * Renders an org summary the way `GET /me/orgs` sends it: snake case JSON.
 *
 * @param summary - The summary to render.
 * @returns The wire object.
 */
function toWire(summary: OrgSummary): Record<string, string> {
  return {
    org_id: summary.orgId,
    slug: summary.slug,
    name: summary.name,
    status: summary.status,
    role: summary.role,
  };
}

describe('parseOrgSummaries @property', () => {
  it('round-trips any list of org summaries through JSON', () => {
    fc.assert(
      fc.property(fc.array(orgSummary, { maxLength: 8 }), (summaries) => {
        const body: unknown = JSON.parse(JSON.stringify(summaries.map(toWire)));
        expect(parseOrgSummaries(body)).toEqual(summaries);
      })
    );
  });

  it('refuses a summary whose org_id is not an upper case ULID', () => {
    fc.assert(
      fc.property(
        orgSummary,
        fc.string().filter((value) => !isOrgId(value)),
        (summary, badId) => {
          const body = [{ ...toWire(summary), org_id: badId }];
          expect(() => parseOrgSummaries(body)).toThrow(TenancyResponseError);
        }
      )
    );
  });
});

describe('parseOrgId @property', () => {
  it('accepts exactly the 26 character Crockford base32 strings', () => {
    fc.assert(
      fc.property(fc.oneof(orgId, fc.string()), (value) => {
        const wellFormed = /^[0-9A-HJKMNP-TV-Z]{26}$/.test(value);
        expect(isOrgId(value)).toBe(wellFormed);
        if (wellFormed) {
          expect(parseOrgId(value)).toBe(value);
        } else {
          expect(() => parseOrgId(value)).toThrow(TypeError);
        }
      })
    );
  });
});

describe('canInOrg @property', () => {
  it('never grants more than the role holds', () => {
    fc.assert(
      fc.property(role, status, permission, (memberRole, orgStatus, perm) => {
        if (canInOrg({ role: memberRole, status: orgStatus }, perm)) {
          expect(can(memberRole, perm)).toBe(true);
        }
      })
    );
  });

  it('allows nothing in an org being deleted or deleted', () => {
    fc.assert(
      fc.property(
        role,
        fc.constantFrom('deleting' as const, 'deleted' as const),
        permission,
        (memberRole, orgStatus, perm) => {
          expect(canInOrg({ role: memberRole, status: orgStatus }, perm)).toBe(
            false
          );
        }
      )
    );
  });

  it('narrows a suspended org to the suspended permissions', () => {
    fc.assert(
      fc.property(role, permission, (memberRole, perm) => {
        expect(canInOrg({ role: memberRole, status: 'suspended' }, perm)).toBe(
          can(memberRole, perm) && SUSPENDED_ORG_PERMISSIONS.has(perm)
        );
      })
    );
  });
});
