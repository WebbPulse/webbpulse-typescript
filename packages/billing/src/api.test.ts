import { createApiClient, type ApiClient } from '@webbpulse/api-client';
import { parseOrgId } from '@webbpulse/tenancy';
import { describe, expect, it, vi } from 'vitest';

import {
  billingPath,
  createCheckoutSession,
  createPortalSession,
  fetchBillingSummary,
} from './api.js';

const ORG_ID = parseOrgId('01M9CSTD79807C31CYYGK897N9');
const SESSION_URL = 'https://checkout.stripe.com/c/session';
const SUMMARY = {
  state: 'none',
  status: null,
  plan: null,
  quantity: 0,
  trial_end: null,
  current_period_end: null,
  grace_ends_at: null,
  source: 'stripe',
  usage: [],
};

interface Recorded {
  method: string;
  url: string;
}

/**
 * Resolves a fetch input to its URL string.
 *
 * @param input - What fetch was called with.
 * @returns The URL.
 */
function urlOf(input: string | URL | Request): string {
  if (typeof input === 'string') {
    return input;
  }
  return input instanceof URL ? input.href : input.url;
}

/**
 * An API client that answers every GET with a billing summary and every POST
 * with a session URL, recording each request.
 *
 * @returns The client and the recorded requests.
 */
function fakeApi(): { client: ApiClient; requests: Recorded[] } {
  const requests: Recorded[] = [];
  const fetchMock = vi.fn(
    (input: string | URL | Request, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      requests.push({ method, url: urlOf(input) });
      const body = method === 'POST' ? { url: SESSION_URL } : SUMMARY;
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );
    }
  );
  return {
    client: createApiClient({
      baseUrl: 'https://api.example.test',
      fetch: fetchMock,
      retries: 0,
    }),
    requests,
  };
}

const CASES = [
  [undefined, ''],
  ['', ''],
  ['/v1', '/v1'],
  ['v1/', '/v1'],
  ['/', ''],
] as const;

describe('billingPath', () => {
  it('defaults to the unprefixed org route', () => {
    expect(billingPath(ORG_ID)).toBe(`/orgs/${ORG_ID}/billing`);
  });

  it.each(CASES)('puts %j in front as %j', (basePath, prefix) => {
    expect(billingPath(ORG_ID, basePath)).toBe(
      `${prefix}/orgs/${ORG_ID}/billing`
    );
  });
});

describe('request helpers', () => {
  it.each(CASES)('send under the prefix %j', async (basePath, prefix) => {
    const { client, requests } = fakeApi();
    const options = basePath === undefined ? {} : { basePath };
    const base = `https://api.example.test${prefix}/orgs/${ORG_ID}/billing`;

    await expect(
      fetchBillingSummary(client, ORG_ID, options)
    ).resolves.toMatchObject({ state: 'none', plan: null });
    await expect(
      createCheckoutSession(client, ORG_ID, { lookupKey: 'team' }, options)
    ).resolves.toBe(SESSION_URL);
    await expect(createPortalSession(client, ORG_ID, options)).resolves.toBe(
      SESSION_URL
    );

    expect(requests).toEqual([
      { method: 'GET', url: base },
      { method: 'POST', url: `${base}/checkout-session` },
      { method: 'POST', url: `${base}/portal-session` },
    ]);
  });

  it('keep the unprefixed routes when called without options', async () => {
    const { client, requests } = fakeApi();
    const base = `https://api.example.test/orgs/${ORG_ID}/billing`;

    await fetchBillingSummary(client, ORG_ID);
    await createCheckoutSession(client, ORG_ID, { lookupKey: 'team' });
    await createPortalSession(client, ORG_ID);

    expect(requests.map((request) => request.url)).toEqual([
      base,
      `${base}/checkout-session`,
      `${base}/portal-session`,
    ]);
  });
});
