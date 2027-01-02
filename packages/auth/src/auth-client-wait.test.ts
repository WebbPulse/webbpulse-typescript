import { createApiClient } from '@webbpulse/api-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthClient } from './auth-client.js';

const BASE_URL = 'https://api.example.test';
const REFRESH = '/api/auth/refresh';
const LOGIN = '/api/auth/login';
const LOGOUT = '/api/auth/logout';
const NOTES = '/notes';
const CREDENTIALS = { email: 'ann@example.test', password: 'pw' };

/** An unsigned token naming `sub`. */
function tokenFor(sub: string, serial = 1): string {
  const part = (value: unknown): string =>
    btoa(JSON.stringify(value)).replace(/=+$/, '');
  return `${part({ alg: 'none' })}.${part({ sub, jti: serial })}.x`;
}

/** A JSON response. */
function json(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

/** A session answer for the one account these tests use. */
function session(serial = 1): Response {
  return json({ access_token: tokenFor('ann', serial), expires_in: 900 });
}

/** A refusal asking the caller to come back later. */
function wait(status: number, seconds?: number): Response {
  return json(
    {},
    status,
    seconds === undefined ? {} : { 'retry-after': String(seconds) }
  );
}

interface Sent {
  path: string;
  authorization: string | null;
}

/** An auth client, an API client over it, and every request they send. */
function setup(routes: Record<string, (call: number) => Response>): {
  auth: AuthClient;
  api: ReturnType<typeof createApiClient>;
  onSessionEnded: ReturnType<typeof vi.fn>;
  to: (path: string) => Sent[];
  statuses: string[];
} {
  const sent: Sent[] = [];
  const to = (path: string): Sent[] =>
    sent.filter((request) => request.path === path);
  const fetch = (
    input: string | URL | Request,
    init?: RequestInit
  ): Promise<Response> => {
    const href = input instanceof Request ? input.url : String(input);
    const path = new URL(href).pathname;
    const route = routes[path];
    if (route === undefined) {
      return Promise.reject(new Error(`No route for ${path}`));
    }
    const call = to(path).length;
    sent.push({
      path,
      authorization: new Headers(init?.headers).get('authorization'),
    });
    return Promise.resolve(route(call));
  };
  const onSessionEnded = vi.fn();
  const auth = new AuthClient({
    baseUrl: BASE_URL,
    clientOptions: { fetch, retries: 0 },
    onSessionEnded,
  });
  const statuses: string[] = [];
  auth.subscribe(() => {
    statuses.push(auth.getState().status);
  });
  const api = createApiClient({ baseUrl: BASE_URL, fetch, auth, retries: 0 });
  return { auth, api, onSessionEnded, to, statuses };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('a refresh the server asks to wait on a page load', () => {
  it.each([429, 503])(
    'stays loading through a 15 minute wait on a %i, then signs in',
    async (status) => {
      const { auth, api, onSessionEnded, to, statuses } = setup({
        [REFRESH]: (call) => (call === 0 ? wait(status, 900) : session()),
        [NOTES]: () => json({}),
      });
      const started = auth.initialize();
      await vi.advanceTimersByTimeAsync(0);
      const retryAt = Date.now() + 900_000;
      expect(auth.getState()).toMatchObject({
        status: 'loading',
        settled: false,
        retryAt,
      });
      const request = api.get(NOTES);

      await vi.advanceTimersByTimeAsync(899_999);
      expect(to(REFRESH)).toHaveLength(1);
      expect(to(NOTES)).toHaveLength(0);

      await vi.advanceTimersByTimeAsync(1);
      await started;
      await request;
      expect(to(REFRESH)).toHaveLength(2);
      expect(to(NOTES)).toEqual([
        { path: NOTES, authorization: `Bearer ${tokenFor('ann')}` },
      ]);
      expect(auth.getState()).toMatchObject({
        status: 'authenticated',
        retryAt: null,
      });
      expect(statuses).not.toContain('anonymous');
      expect(onSessionEnded).not.toHaveBeenCalled();
    }
  );

  it('backs off when the answer names no wait', async () => {
    const { auth, to } = setup({
      [REFRESH]: (call) => (call < 2 ? wait(429) : session()),
    });
    const started = auth.initialize();
    await vi.advanceTimersByTimeAsync(999);
    expect(to(REFRESH)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(to(REFRESH)).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(2_000);
    await started;
    expect(to(REFRESH)).toHaveLength(3);
    expect(auth.getState().status).toBe('authenticated');
  });

  it('ends signed out when the next try answers 401', async () => {
    const { auth, to } = setup({
      [REFRESH]: (call) => (call === 0 ? wait(429, 5) : json({}, 401)),
    });
    const started = auth.initialize();
    await vi.advanceTimersByTimeAsync(5_000);
    await started;
    expect(auth.getState()).toMatchObject({
      status: 'anonymous',
      retryAt: null,
    });
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(to(REFRESH)).toHaveLength(2);
  });

  it('lets a person sign in by hand, which ends the wait', async () => {
    const { auth, to } = setup({
      [REFRESH]: () => wait(429, 60),
      [LOGIN]: () => json({ access_token: tokenFor('ann') }),
    });
    const started = auth.initialize();
    await vi.advanceTimersByTimeAsync(0);

    await auth.login(CREDENTIALS);

    await started;
    expect(auth.getState()).toMatchObject({
      status: 'authenticated',
      retryAt: null,
    });
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(to(REFRESH)).toHaveLength(1);
  });

  it('goes on waiting after a failed sign-in', async () => {
    const { auth, to, statuses } = setup({
      [REFRESH]: (call) => (call === 0 ? wait(429, 60) : session()),
      [LOGIN]: () => json({}, 401),
    });
    const started = auth.initialize();
    await vi.advanceTimersByTimeAsync(0);

    await expect(auth.login(CREDENTIALS)).rejects.toThrow();
    expect(auth.getState().status).toBe('loading');
    expect(auth.getState().retryAt).not.toBeNull();

    await vi.advanceTimersByTimeAsync(60_000);
    await started;
    expect(to(REFRESH)).toHaveLength(2);
    expect(auth.getState().status).toBe('authenticated');
    expect(statuses).not.toContain('anonymous');
  });

  it('stops waiting once a sign-in asks for a second factor', async () => {
    const { auth, to } = setup({
      [REFRESH]: () => wait(429, 60),
      [LOGIN]: () =>
        json({ mfa_required: true, mfa_ticket: 't', factors: ['totp'] }),
    });
    const started = auth.initialize();
    await vi.advanceTimersByTimeAsync(0);
    await auth.login(CREDENTIALS);
    await started;
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(to(REFRESH)).toHaveLength(1);
    expect(auth.getState().pendingMfa).toMatchObject({ ticket: 't' });
  });

  it('stops waiting on a sign-out', async () => {
    const { auth, to } = setup({
      [REFRESH]: () => wait(429, 60),
      [LOGOUT]: () => json({}),
    });
    const started = auth.initialize();
    await vi.advanceTimersByTimeAsync(0);
    await auth.logout();
    await started;
    expect(auth.getState()).toMatchObject({
      status: 'anonymous',
      retryAt: null,
    });
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(to(REFRESH)).toHaveLength(1);
  });
});

describe('a refresh the server asks to wait while signed in', () => {
  it.each([429, 503])(
    'keeps the session on a %i and refreshes once after the wait',
    async (status) => {
      const { auth, api, onSessionEnded, to } = setup({
        [REFRESH]: (call) =>
          call === 1 ? wait(status, 900) : session(call + 1),
        [NOTES]: () => json({}),
      });
      await auth.initialize();

      await expect(auth.refresh()).resolves.toBeNull();
      expect(auth.getState()).toMatchObject({
        status: 'authenticated',
        retryAt: Date.now() + 900_000,
      });
      await expect(auth.refresh()).resolves.toBeNull();
      expect(to(REFRESH)).toHaveLength(2);

      await vi.advanceTimersByTimeAsync(899_999);
      expect(to(REFRESH)).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(to(REFRESH)).toHaveLength(3);
      expect(auth.getState()).toMatchObject({
        status: 'authenticated',
        retryAt: null,
        error: null,
      });
      await api.get(NOTES);
      expect(to(NOTES)[0]?.authorization).toBe(
        `Bearer ${tokenFor('ann', 3)}`
      );
      expect(onSessionEnded).not.toHaveBeenCalled();
    }
  );

  it('sends nothing with an expired token during the wait', async () => {
    const { auth, api, to } = setup({
      [REFRESH]: (call) =>
        call === 0
          ? json({ access_token: tokenFor('ann'), expires_in: 60 })
          : wait(429, 900),
      [NOTES]: () => json({}),
    });
    await auth.initialize();
    await auth.refresh();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(auth.getAccessToken()).toBeNull();
    await api.get(NOTES).catch(() => undefined);
    expect(to(NOTES).every((request) => request.authorization === null)).toBe(
      true
    );
    expect(auth.getState().status).toBe('authenticated');
  });

  it('still ends the session on a 401', async () => {
    const { auth, onSessionEnded } = setup({
      [REFRESH]: (call) => (call === 0 ? session() : json({}, 401)),
    });
    await auth.initialize();
    await expect(auth.refresh()).resolves.toBeNull();
    expect(auth.getState().status).toBe('anonymous');
    expect(onSessionEnded).toHaveBeenCalledTimes(1);
  });
});
