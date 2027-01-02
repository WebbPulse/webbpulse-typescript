import { render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';

import { useAuth } from './react.js';
import {
  STUB_ACCESS_TOKEN,
  createAuthWrapper,
  jsonResponse,
  mockFetch,
  signedInAuthClient,
  stubAuthClient,
  stubAccessToken,
  stubAuthenticator,
  tokenResponse,
  unauthorizedResponse,
} from './testing.js';

const A1 = stubAccessToken('user-1', 'a1');

interface User {
  id: string;
}

const USER: User = { id: 'u_1' };

describe('stubAuthClient', () => {
  it('stays anonymous by default, since the refresh answers 401', async () => {
    const client = stubAuthClient<User>({ user: USER });
    await expect(client.initialize()).resolves.toBeNull();
    expect(client.getState().status).toBe('anonymous');
    expect(client.getAccessToken()).toBeNull();
  });

  it('is signed out when the stubbed fetch answers unauthorizedResponse', async () => {
    const client = stubAuthClient<User>({
      user: USER,
      fetch: () => Promise.resolve(unauthorizedResponse()),
    });
    await client.initialize();
    expect(client.getState()).toMatchObject({
      status: 'anonymous',
      user: null,
      settled: true,
    });
  });

  it('resolves the user through a mockFetch route', async () => {
    const api = mockFetch({
      'POST /api/auth/refresh': {
        body: { access_token: A1, expires_in: 600 },
      },
    });
    const client = stubAuthClient<User>({ fetch: api.fetch, user: USER });

    await expect(client.initialize()).resolves.toEqual(USER);

    expect(client.getAccessToken()).toBe(A1);
    expect(api.requests.map((r) => `${r.method} ${r.path}`)).toEqual([
      'POST /api/auth/refresh',
    ]);
    expect(api.unrouted).toEqual([]);
  });

  it('wires the authenticator into passkey ceremonies', async () => {
    const authenticator = stubAuthenticator('cred-9');
    const api = mockFetch({
      'POST /api/auth/login/passkey/options': {
        body: {
          challenge_id: 'ch_1',
          publicKey: { challenge: 'Y2hhbA', allowCredentials: [] },
        },
      },
      'POST /api/auth/login/passkey/verify': {
        body: { access_token: A1, expires_in: 600 },
      },
    });
    const client = stubAuthClient<User>({
      fetch: api.fetch,
      user: USER,
      webAuthn: authenticator,
    });

    const outcome = await client.signInWithPasskey();

    expect(outcome.ok).toBe(true);

    expect(authenticator.getCalls).toHaveLength(1);
    expect(authenticator.createCalls).toEqual([]);
    const verify = api.requests.find(
      (r) => r.path === '/api/auth/login/passkey/verify'
    );
    expect(verify?.body).toMatchObject({
      challenge_id: 'ch_1',
      credential: { id: 'cred-9' },
    });
  });
});

describe('signedInAuthClient', () => {
  it('reports the user once initialized', async () => {
    const client = signedInAuthClient(USER);
    await expect(client.initialize()).resolves.toEqual(USER);
    expect(client.getState().status).toBe('authenticated');
    expect(client.getAccessToken()).toBe(STUB_ACCESS_TOKEN);
  });

  it('settles under a wrapper that initializes on mount', async () => {
    /** Prints the session status and user id. */
    function Who(): ReactNode {
      const { status, user } = useAuth();
      return (
        <span data-testid="who">{`${status}:${String(user !== null)}`}</span>
      );
    }

    render(<Who />, {
      wrapper: createAuthWrapper(signedInAuthClient(USER), {
        initializeOnMount: true,
      }),
    });

    await waitFor(() => {
      expect(screen.getByTestId('who').textContent).toBe('authenticated:true');
    });
  });
});

describe('mockFetch', () => {
  it('records method, url, query, body and headers', async () => {
    const api = mockFetch({ 'PUT /items/1': { status: 204 } });

    const response = await api.fetch('https://api.test/items/1?draft=yes', {
      method: 'put',
      body: JSON.stringify({ name: 'one' }),
      headers: { 'x-trace': 't1' },
    });

    expect(response.status).toBe(204);
    const [request] = api.requests;
    expect(request?.method).toBe('PUT');
    expect(request?.url).toBe('https://api.test/items/1?draft=yes');
    expect(request?.path).toBe('/items/1');
    expect(request?.query.get('draft')).toBe('yes');
    expect(request?.body).toEqual({ name: 'one' });
    expect(request?.headers.get('x-trace')).toBe('t1');
  });

  it('keeps a body that is not JSON as it was sent', async () => {
    const api = mockFetch({ 'POST /raw': { status: 200 } });
    await api.fetch('/raw', { method: 'POST', body: 'plain text' });
    expect(api.requests[0]?.body).toBe('plain text');
    expect(api.requests[0]?.url).toBe('/raw');
  });

  it('answers with a status and JSON body, a Response, or a function of the request', async () => {
    const api = mockFetch({
      'GET /a': { status: 201, body: { ok: 1 } },
      'GET /b': jsonResponse({ ok: 2 }, 202),
      'POST /c': (request) => ({ body: { echoed: request.body } }),
    });

    const a = await api.fetch('/a');
    const b = await api.fetch('/b');
    const c = await api.fetch('/c', {
      method: 'POST',
      body: JSON.stringify({ n: 3 }),
    });

    expect([a.status, await a.json()]).toEqual([201, { ok: 1 }]);
    expect([b.status, await b.json()]).toEqual([202, { ok: 2 }]);
    expect(await c.json()).toEqual({ echoed: { n: 3 } });
  });

  it('adds and replaces routes mid-test', async () => {
    const api = mockFetch({ 'GET /x': { body: 1 } });
    api.route('GET /x', tokenResponse('t2'));
    api.route('DELETE /x', { status: 204 });

    expect(await (await api.fetch('/x')).json()).toMatchObject({
      access_token: 't2',
    });
    expect((await api.fetch('/x', { method: 'DELETE' })).status).toBe(204);
  });

  it('answers an unknown route with a 404 envelope naming it', async () => {
    const api = mockFetch();

    const response = await api.fetch('/missing');

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({
      status: 404,
      message: 'mockFetch: no route for GET /missing.',
    });
    expect(api.unrouted.map((r) => r.path)).toEqual(['/missing']);
  });

  it('rejects an unknown route when told to', async () => {
    const api = mockFetch({}, { unrouted: 'reject' });
    await expect(api.fetch('/missing', { method: 'POST' })).rejects.toThrow(
      'mockFetch: no route for POST /missing.'
    );
    expect(api.requests).toHaveLength(1);
  });

  it('reads the method and URL of a Request input', async () => {
    const api = mockFetch({ 'PATCH /r': { status: 200 } });
    await api.fetch(new Request('https://api.test/r', { method: 'PATCH' }));
    expect(api.requests[0]?.method).toBe('PATCH');
    expect(api.unrouted).toEqual([]);
  });
});

describe('stubAuthenticator', () => {
  it('records each ceremony and answers with its credential', async () => {
    const authenticator = stubAuthenticator();

    const created = await authenticator.create({ publicKey: 'p1' });
    const asserted = await authenticator.get({ publicKey: 'p2' });

    expect(created).toEqual({ id: 'cred-1', type: 'public-key' });
    expect(asserted).toEqual({ id: 'cred-1', type: 'public-key' });
    expect(authenticator.createCalls).toEqual([{ publicKey: 'p1' }]);
    expect(authenticator.getCalls).toEqual([{ publicKey: 'p2' }]);
  });
});
