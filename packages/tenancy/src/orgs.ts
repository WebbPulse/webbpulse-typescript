/**
 * The org identifier, the org summary the API returns, and the boundary that
 * validates `GET /me/orgs` before anything in the browser trusts it.
 */

import { ApiError, type ApiClient } from '@webbpulse/api-client';

import {
  isOrgRole,
  isOrgStatus,
  type OrgRole,
  type OrgStatus,
} from './roles.js';

/** An org's ULID: 26 Crockford base32 characters, upper case. */
export type OrgId = string & { readonly __brand: 'OrgId' };

/** The default path of the signed-in user's org list. */
export const MY_ORGS_PATH = '/me/orgs';

const ORG_ID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/** One org the signed-in user belongs to, and their role in it. */
export interface OrgSummary {
  /** The org's ULID. */
  orgId: OrgId;
  /** The immutable URL slug. */
  slug: string;
  /** The mutable display name. */
  name: string;
  /** Where the org is in its lifecycle. */
  status: OrgStatus;
  /** The signed-in user's role in the org. */
  role: OrgRole;
}

/** A response body that does not match the shared tenancy contract. */
export class TenancyResponseError extends Error {
  /** The body that failed validation. */
  readonly body: unknown;

  /**
   * @param message - What was wrong with the body.
   * @param body - The body that failed validation.
   */
  constructor(message: string, body: unknown) {
    super(message);
    this.name = 'TenancyResponseError';
    this.body = body;
  }
}

/**
 * Narrows a string to an {@link OrgId}.
 *
 * @param value - The value to check.
 * @returns True when the value is a well-formed upper case ULID.
 */
export function isOrgId(value: unknown): value is OrgId {
  return typeof value === 'string' && ORG_ID_PATTERN.test(value);
}

/**
 * Parses a string into an {@link OrgId}.
 *
 * @param value - A candidate org id, such as a route parameter.
 * @returns The value, branded.
 * @throws TypeError when the value is not a well-formed ULID.
 */
export function parseOrgId(value: string): OrgId {
  if (!isOrgId(value)) {
    throw new TypeError(`Not an org id: ${JSON.stringify(value)}.`);
  }
  return value;
}

/**
 * Narrows an unknown value to a plain object whose fields can be read.
 *
 * @param value - The value to check.
 * @returns True for a non-null, non-array object.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Validates one wire org summary and maps it to {@link OrgSummary}.
 *
 * @param body - One element of the `GET /me/orgs` array, snake case.
 * @returns The validated summary.
 * @throws TenancyResponseError when a field is missing or has the wrong type.
 */
export function parseOrgSummary(body: unknown): OrgSummary {
  if (!isRecord(body)) {
    throw new TenancyResponseError('An org summary must be an object.', body);
  }
  const orgId = body['org_id'];
  const slug = body['slug'];
  const name = body['name'];
  const status = body['status'];
  const role = body['role'];
  if (!isOrgId(orgId)) {
    throw new TenancyResponseError('An org summary has no valid org_id.', body);
  }
  if (typeof slug !== 'string' || typeof name !== 'string') {
    throw new TenancyResponseError(
      'An org summary needs a string slug and name.',
      body
    );
  }
  if (!isOrgStatus(status)) {
    throw new TenancyResponseError(
      'An org summary has an unknown status.',
      body
    );
  }
  if (!isOrgRole(role)) {
    throw new TenancyResponseError('An org summary has an unknown role.', body);
  }
  return { orgId, slug, name, status, role };
}

/**
 * Validates the `GET /me/orgs` body.
 *
 * @param body - The parsed JSON response.
 * @returns Every org in the body, in the server's order.
 * @throws TenancyResponseError when the body is not an array of org summaries.
 */
export function parseOrgSummaries(body: unknown): OrgSummary[] {
  if (!Array.isArray(body)) {
    throw new TenancyResponseError('GET /me/orgs must return an array.', body);
  }
  const entries: readonly unknown[] = body;
  return entries.map(parseOrgSummary);
}

/**
 * Fetches and validates the signed-in user's orgs.
 *
 * @param client - The API client, already bound to the product's API.
 * @param options - `path` overrides {@link MY_ORGS_PATH}; `signal` aborts.
 * @returns The validated org list.
 * @throws TenancyResponseError when the body breaks the contract, or the
 *   client's own error when the request fails.
 */
export async function fetchMyOrgs(
  client: ApiClient,
  options: { path?: string; signal?: AbortSignal } = {}
): Promise<OrgSummary[]> {
  const response = await client.get<unknown>(
    options.path ?? MY_ORGS_PATH,
    options.signal === undefined ? {} : { signal: options.signal }
  );
  return parseOrgSummaries(response.data);
}

/**
 * Whether an error is the API saying the org is gone to this user: unknown,
 * not a member, or being deleted all answer 404 so an org's existence never
 * leaks.
 *
 * @param error - Anything thrown by an org-scoped call.
 * @returns True for an {@link ApiError} with status 404.
 */
export function isOrgNotFound(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}
