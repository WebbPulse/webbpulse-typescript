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

/**
 * The billing path for an org.
 *
 * @param orgId - The org.
 * @returns `/orgs/<org_id>/billing`.
 */
export function billingPath(orgId: OrgId): string {
  return `/orgs/${encodeURIComponent(orgId)}/billing`;
}

/**
 * Fetches and validates an org's billing summary.
 *
 * @param client - The API client, already bound to the product's API.
 * @param orgId - The org.
 * @param options - `signal` aborts the request.
 * @returns The validated summary.
 * @throws BillingResponseError when the body breaks the contract, or the
 *   client's own error when the request fails.
 */
export async function fetchBillingSummary(
  client: ApiClient,
  orgId: OrgId,
  options: { signal?: AbortSignal } = {}
): Promise<BillingSummary> {
  const response = await client.get<unknown>(
    billingPath(orgId),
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
 * @returns The Checkout URL to send the browser to.
 * @throws BillingResponseError when the response has no `https` URL, or the
 *   client's own error when the request fails.
 */
export async function createCheckoutSession(
  client: ApiClient,
  orgId: OrgId,
  request: CheckoutRequest
): Promise<string> {
  const response = await client.post<unknown>(
    `${billingPath(orgId)}/checkout-session`,
    { lookup_key: request.lookupKey, quantity: request.quantity ?? 1 }
  );
  return parseSessionUrl(response.data);
}

/**
 * Creates a Stripe customer portal session for an org.
 *
 * @param client - The API client.
 * @param orgId - The org whose billing to manage.
 * @returns The portal URL to send the browser to.
 * @throws BillingResponseError when the response has no `https` URL, or the
 *   client's own error when the request fails.
 */
export async function createPortalSession(
  client: ApiClient,
  orgId: OrgId
): Promise<string> {
  const response = await client.post<unknown>(
    `${billingPath(orgId)}/portal-session`
  );
  return parseSessionUrl(response.data);
}
