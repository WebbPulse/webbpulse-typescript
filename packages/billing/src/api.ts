/**
 * The three org billing routes, called through `@webbpulse/api-client` and
 * validated before anything in the browser trusts them.
 */

import type { ApiClient } from '@webbpulse/api-client';
import type { OrgId } from '@webbpulse/tenancy';

import {
  parseBillingSummary,
  parseSessionUrl,
  type BillingSummary,
} from './summary.js';

/** Where a product mounts its org billing routes. */
export interface BillingPathOptions {
  /**
   * The API path prefix the org routes sit under, such as `/v1`. Defaults to
   * `''`, which serves `/orgs/<org_id>/billing`.
   */
  basePath?: string;
}

/**
 * Normalises a path prefix to a leading slash and no trailing one.
 *
 * @param basePath - The prefix as given, such as `v1/` or `/v1`.
 * @returns `''` for an empty prefix, otherwise `/<segments>`.
 */
function normaliseBasePath(basePath: string): string {
  const segments = basePath.split('/').filter((segment) => segment !== '');
  return segments.length === 0 ? '' : `/${segments.join('/')}`;
}

/**
 * The billing path for an org.
 *
 * @param orgId - The org.
 * @param basePath - The API path prefix, such as `/v1`. Defaults to `''`.
 * @returns `<basePath>/orgs/<org_id>/billing`.
 */
export function billingPath(orgId: OrgId, basePath = ''): string {
  return `${normaliseBasePath(basePath)}/orgs/${encodeURIComponent(orgId)}/billing`;
}

/**
 * Fetches and validates an org's billing summary.
 *
 * @param client - The API client, already bound to the product's API.
 * @param orgId - The org.
 * @param options - `signal` aborts the request; `basePath` is the API path
 *   prefix.
 * @returns The validated summary.
 * @throws BillingResponseError when the body breaks the contract, or the
 *   client's own error when the request fails.
 */
export async function fetchBillingSummary(
  client: ApiClient,
  orgId: OrgId,
  options: BillingPathOptions & { signal?: AbortSignal } = {}
): Promise<BillingSummary> {
  const response = await client.get(
    billingPath(orgId, options.basePath),
    options.signal === undefined ? {} : { signal: options.signal }
  );
  return parseBillingSummary(response.data);
}

/** What to buy through Checkout. */
export interface CheckoutRequest {
  /** The Stripe price lookup key. */
  lookupKey: string;
  /** The subscription quantity. Defaults to 1. */
  quantity?: number;
}

/**
 * Creates a Stripe Checkout session for an org.
 *
 * @param client - The API client.
 * @param orgId - The org that will own the subscription.
 * @param request - The plan and quantity.
 * @param options - `basePath` is the API path prefix.
 * @returns The Checkout URL to send the browser to.
 * @throws BillingResponseError when the response has no `https` URL, or the
 *   client's own error when the request fails.
 */
export async function createCheckoutSession(
  client: ApiClient,
  orgId: OrgId,
  request: CheckoutRequest,
  options: BillingPathOptions = {}
): Promise<string> {
  const response = await client.post(
    `${billingPath(orgId, options.basePath)}/checkout-session`,
    {
      lookup_key: request.lookupKey,
      quantity: request.quantity ?? 1,
    }
  );
  return parseSessionUrl(response.data);
}

/**
 * Creates a Stripe customer portal session for an org.
 *
 * @param client - The API client.
 * @param orgId - The org whose billing to manage.
 * @param options - `basePath` is the API path prefix.
 * @returns The portal URL to send the browser to.
 * @throws BillingResponseError when the response has no `https` URL, or the
 *   client's own error when the request fails.
 */
export async function createPortalSession(
  client: ApiClient,
  orgId: OrgId,
  options: BillingPathOptions = {}
): Promise<string> {
  const response = await client.post(
    `${billingPath(orgId, options.basePath)}/portal-session`
  );
  return parseSessionUrl(response.data);
}
