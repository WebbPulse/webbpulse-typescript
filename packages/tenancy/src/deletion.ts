/**
 * Org deletion: the public erasure commitment, the receipt the API returns
 * once an org's key is shredded, and the call that deletes an org.
 */

import type { ApiClient } from '@webbpulse/api-client';

import { isOrgId, isRecord, TenancyResponseError, type OrgId } from './orgs.js';

/**
 * The public erasure commitment every product shows before an org is
 * deleted. The wording is shared across products and must not change per
 * product.
 */
export const ERASURE_COMMITMENT =
  'Deleted org data is permanently unrecoverable within 30 days of deletion.';

/** What `DELETE /orgs/{org_id}` returns once the org's key is shredded. */
export interface OrgDeletionReceipt {
  /** The deleted org's ULID. */
  orgId: OrgId;
  /** When the org's key-encryption key was shredded, as an ISO 8601 timestamp. */
  shreddedAt: string;
  /**
   * When the org's data becomes unrecoverable everywhere, backups included,
   * as an ISO 8601 timestamp.
   */
  unrecoverableBy: string;
}

/**
 * Narrows a value to a string that parses as a timestamp.
 *
 * @param value - The value to check.
 * @returns True for a string `Date.parse` accepts.
 */
function isTimestamp(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}

/**
 * Builds the path of one org.
 *
 * @param orgId - The org's ULID.
 * @returns `/orgs/{org_id}`.
 */
function orgPath(orgId: OrgId): string {
  return `/orgs/${orgId}`;
}

/**
 * Validates the `DELETE /orgs/{org_id}` body and maps it to
 * {@link OrgDeletionReceipt}.
 *
 * @param body - The parsed JSON response, snake case.
 * @returns The validated receipt.
 * @throws TenancyResponseError when a field is missing or malformed.
 */
export function parseOrgDeletionReceipt(body: unknown): OrgDeletionReceipt {
  if (!isRecord(body)) {
    throw new TenancyResponseError(
      'An org deletion receipt must be an object.',
      body
    );
  }
  const orgId = body['org_id'];
  const shreddedAt = body['shredded_at'];
  const unrecoverableBy = body['unrecoverable_by'];
  if (!isOrgId(orgId)) {
    throw new TenancyResponseError(
      'An org deletion receipt has no valid org_id.',
      body
    );
  }
  if (!isTimestamp(shreddedAt)) {
    throw new TenancyResponseError(
      'An org deletion receipt has no valid shredded_at.',
      body
    );
  }
  if (!isTimestamp(unrecoverableBy)) {
    throw new TenancyResponseError(
      'An org deletion receipt has no valid unrecoverable_by.',
      body
    );
  }
  return { orgId, shreddedAt, unrecoverableBy };
}

/**
 * Deletes an org through `DELETE /orgs/{org_id}` and validates the receipt.
 * The API requires `org:delete`.
 *
 * @param client - The API client, already bound to the product's API.
 * @param orgId - The org to delete.
 * @returns The validated receipt.
 * @throws TenancyResponseError when the body breaks the contract, or the
 *   client's own error when the request fails.
 */
export async function deleteOrg(
  client: ApiClient,
  orgId: OrgId
): Promise<OrgDeletionReceipt> {
  const response = await client.delete<unknown>(orgPath(orgId));
  return parseOrgDeletionReceipt(response.data);
}
