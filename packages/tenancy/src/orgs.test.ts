import { ApiError, createApiClient } from '@webbpulse/api-client';
import { describe, expect, it, vi } from 'vitest';

import {
  fetchMyOrgs,
  isOrgId,
  isOrgNotFound,
  parseOrgId,
  parseOrgSummaries,
  TenancyResponseError,
} from './orgs.js';

const ACME = {
  org_id: '01M9CSTD79807C31CYYGK897N9',
  slug: 'acme',
  name: 'Acme',
  status: 'active',
  role: 'owner',
};

describe('parseOrgId', () => {
  it('accepts an upper case ULID', () => {
    expect(parseOrgId(ACME.org_id)).toBe(ACME.org_id);
  });

  it('rejects a lower case or short id', () => {
    expect(isOrgId(ACME.org_id.toLowerCase())).toBe(false);
    expect(() => parseOrgId('01M9')).toThrow(TypeError);
  });
});

describe('parseOrgSummaries', () => {
  it('maps the snake case wire shape', () => {
    expect(parseOrgSummaries([ACME])).toEqual([
      {
        orgId: ACME.org_id,
        slug: 'acme',
        name: 'Acme',
        status: 'active',
        role: 'owner',
      },
    ]);
  });

  it.each([
    ['a non-array body', { orgs: [ACME] }],
    ['an unknown role', [{ ...ACME, role: 'superuser' }]],
    ['an unknown status', [{ ...ACME, status: 'frozen' }]],
    ['a malformed org id', [{ ...ACME, org_id: 'acme' }]],
    ['a missing name', [{ ...ACME, name: undefined }]],
  ])('rejects %s', (_label, body) => {
    expect(() => parseOrgSummaries(body)).toThrow(TenancyResponseError);
  });
});

describe('fetchMyOrgs', () => {
  it('reads GET /me/orgs through the API client', async () => {
    const fetchMock = vi.fn((input: string | URL | Request) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      expect(url).toBe('https://api.example.test/me/orgs');
      return Promise.resolve(
        new Response(JSON.stringify([ACME]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );
    });
    const client = createApiClient({
      baseUrl: 'https://api.example.test',
      fetch: fetchMock,
      retries: 0,
    });
    const orgs = await fetchMyOrgs(client);
    expect(orgs.map((org) => org.slug)).toEqual(['acme']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('isOrgNotFound', () => {
  it('is true only for a 404 ApiError', () => {
    const notFound = new ApiError({
      status: 404,
      statusText: 'Not Found',
      body: null,
      url: 'https://api.example.test/orgs/x',
      method: 'GET',
    });
    expect(isOrgNotFound(notFound)).toBe(true);
    expect(isOrgNotFound(new Error('404'))).toBe(false);
  });
});
