import { ApiError, createApiClient } from '@webbpulse/api-client';
import { describe, expect, it, vi } from 'vitest';

import {
  deleteOrg,
  ERASURE_COMMITMENT,
  parseOrgDeletionReceipt,
} from './deletion.js';
import { parseOrgId, TenancyResponseError } from './orgs.js';

const ACME_ID = '01M9CSTD79807C31CYYGK897N9';

const RECEIPT = {
  org_id: ACME_ID,
  shredded_at: '2026-12-09T10:00:00Z',
  unrecoverable_by: '2027-01-08T10:00:00Z',
};

/**
 * Reads the URL a fetch call was made with.
 *
 * @param input - The fetch input.
 * @returns The absolute URL.
 */
function urlOf(input: string | URL | Request): string {
  if (typeof input === 'string') {
    return input;
  }
  return input instanceof URL ? input.href : input.url;
}

describe('ERASURE_COMMITMENT', () => {
  it('states the public commitment word for word', () => {
    expect(ERASURE_COMMITMENT).toBe(
      'Deleted org data is permanently unrecoverable within 30 days of deletion.'
    );
  });
});

describe('parseOrgDeletionReceipt', () => {
  it('maps the snake case wire shape', () => {
    expect(parseOrgDeletionReceipt(RECEIPT)).toEqual({
      orgId: ACME_ID,
      shreddedAt: '2026-12-09T10:00:00Z',
      unrecoverableBy: '2027-01-08T10:00:00Z',
    });
  });

  it.each([
    ['a non-object body', [RECEIPT]],
    ['a null body', null],
    ['a missing org_id', { ...RECEIPT, org_id: undefined }],
    ['a malformed org_id', { ...RECEIPT, org_id: 'acme' }],
    ['a missing shredded_at', { ...RECEIPT, shredded_at: undefined }],
    ['a malformed shredded_at', { ...RECEIPT, shredded_at: 'yesterday' }],
    ['a numeric shredded_at', { ...RECEIPT, shredded_at: 1765274400 }],
    ['a missing unrecoverable_by', { ...RECEIPT, unrecoverable_by: undefined }],
    ['a malformed unrecoverable_by', { ...RECEIPT, unrecoverable_by: '' }],
    [
      'camel case keys',
      {
        orgId: ACME_ID,
        shreddedAt: RECEIPT.shredded_at,
        unrecoverableBy: RECEIPT.unrecoverable_by,
      },
    ],
  ])('rejects %s', (_label, body) => {
    expect(() => parseOrgDeletionReceipt(body)).toThrow(TenancyResponseError);
  });
});

describe('deleteOrg', () => {
  it('sends DELETE /orgs/{org_id} and returns the validated receipt', async () => {
    const fetchMock = vi.fn(
      (input: string | URL | Request, init?: RequestInit) => {
        expect(urlOf(input)).toBe(`https://api.example.test/orgs/${ACME_ID}`);
        expect(init?.method).toBe('DELETE');
        return Promise.resolve(
          new Response(JSON.stringify(RECEIPT), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        );
      }
    );
    const client = createApiClient({
      baseUrl: 'https://api.example.test',
      fetch: fetchMock,
      retries: 0,
    });
    const receipt = await deleteOrg(client, parseOrgId(ACME_ID));
    expect(receipt.orgId).toBe(ACME_ID);
    expect(receipt.unrecoverableBy).toBe(RECEIPT.unrecoverable_by);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('rejects a body that breaks the contract', async () => {
    const client = createApiClient({
      baseUrl: 'https://api.example.test',
      fetch: () =>
        Promise.resolve(
          new Response(JSON.stringify({ org_id: ACME_ID }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        ),
      retries: 0,
    });
    await expect(deleteOrg(client, parseOrgId(ACME_ID))).rejects.toThrow(
      TenancyResponseError
    );
  });

  it('surfaces the API error when the request is refused', async () => {
    const client = createApiClient({
      baseUrl: 'https://api.example.test',
      fetch: () =>
        Promise.resolve(
          new Response(JSON.stringify({ detail: 'forbidden' }), {
            status: 403,
            headers: { 'content-type': 'application/json' },
          })
        ),
      retries: 0,
    });
    await expect(deleteOrg(client, parseOrgId(ACME_ID))).rejects.toThrow(
      ApiError
    );
  });
});
