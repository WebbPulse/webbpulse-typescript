import {
  ApiError,
  ApiNetworkError,
  ApiResponseValidationError,
  configureReachability,
  createApiClient,
  reportNetworkSuccess,
} from '@webbpulse/api-client';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  expectTypeOf,
  it,
  vi,
  type Mock,
} from 'vitest';

import {
  AuthClient,
  createAuthClient,
  receiveBootData,
  type AuthClientOptions,
  type AuthState,
  type TimerHandle,
} from './auth-client.js';
import { AuthSessionEndedError } from './errors.js';
import { stubAccessToken } from './testing-fetch.js';

const A1 = stubAccessToken('user-1', 'a1');
const A2 = stubAccessToken('user-1', 'a2');

interface User {
  id: string;
  email: string;
}

/**
 * Narrows a test user.
 *
 * @param value - The untyped user.
 * @returns The user.
 * @throws Error when the value is not a user.
 */
function parseUser(value: unknown): User {
  if (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    typeof value.id === 'string' &&
    'email' in value &&
    typeof value.email === 'string'
  ) {
    return { id: value.id, email: value.email };
  }
  throw new Error('not a user');
}

const ALICE: User = { id: 'u_1', email: 'alice@example.test' };

/**
 * A real timer handle whose timer never fires, for an injected `setTimeoutImpl`
 * that records the handler instead of arming it.
 *
 * @returns The handle.
 */
function inertHandle(): TimerHandle {
  const handle = setTimeout(() => undefined, 0);
  clearTimeout(handle);
  return handle;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** The envelope every WebbPulse backend renders on a non 2xx. */
function envelope(status: number, code: string, message = 'Denied.'): Response {
  return jsonResponse(
    {
      success: false,
      status,
      message,
      request_id: 'req_test',
      error_code: code,
    },
    status
  );
}

/**
 * A fetch stub routed by URL rather than by call order, since the concurrency
 * tests put several requests in flight at once and arrival order is the thing
 * under test rather than the thing that picks the response.
 */
function routedFetch(routes: {
  [pathSuffix: string]: (call: number, init: RequestInit) => Response | Error;
}): Mock {
  const counts = new Map<string, number>();
  return vi.fn((url: string | URL, init: RequestInit = {}) => {
    const href = typeof url === 'string' ? url : url.href;
    const key = Object.keys(routes)
      .sort((a, b) => b.length - a.length)
      .find((suffix) => href.includes(suffix));
    if (key === undefined) {
      return Promise.reject(new Error(`No route stubbed for ${href}`));
    }
    const seen = counts.get(key) ?? 0;
    counts.set(key, seen + 1);
    const handler = routes[key];
    if (handler === undefined) {
      return Promise.reject(new Error(`No route stubbed for ${href}`));
    }
    const result = handler(seen, init);
    return result instanceof Error
      ? Promise.reject(result)
      : Promise.resolve(result);
  });
}

/** An auth client over a stubbed fetch, with timers off unless asked for. */
function authWith(
  fetchMock: Mock,
  options: Partial<AuthClientOptions<User>> = {}
): AuthClient<User> {
  return createAuthClient<User>({
    parseUser,
    baseUrl: 'https://api.example.test',
    disableProactiveRefresh: true,
    clientOptions: { fetch: fetchMock, retries: 0 },
    ...options,
  });
}

/** The fetch mock's calls whose URL contains `pathSuffix`. */
function callsTo(
  fetchMock: Mock,
  pathSuffix: string
): [string | URL, RequestInit][] {
  return (fetchMock.mock.calls as [string | URL, RequestInit][]).filter(
    ([url]) => String(url).includes(pathSuffix)
  );
}

/** The Authorization header the first request to `pathSuffix` carried. */
function bearerFor(fetchMock: Mock, pathSuffix: string): string | null {
  const call = callsTo(fetchMock, pathSuffix)[0];
  if (call === undefined) {
    throw new Error(`No request was made to ${pathSuffix}.`);
  }
  return new Headers(call[1].headers).get('authorization');
}

/** A deferred, for holding a stubbed response open across assertions. */
function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe('AuthClient construction', () => {
  it('requires a base URL or a client', () => {
    expect(() => new AuthClient({})).toThrow(/baseUrl or an existing client/);
  });

  it('starts unknown with no token', () => {
    const auth = authWith(routedFetch({}));
    expect(auth.getAccessToken()).toBeNull();
    expect(auth.getState()).toEqual({
      status: 'unknown',
      user: null,
      hasAccessToken: false,
      error: null,
      sessionEnded: null,
      pendingMfa: null,
      retryAt: null,
      signOutUnconfirmed: false,
      settled: false,
    });
  });

  it('sends credentials on every request, so the cookie is attached', async () => {
    const fetchMock = routedFetch({
      '/api/auth/refresh': () =>
        jsonResponse({ access_token: A1, expires_in: 600 }),
    });
    const auth = authWith(fetchMock);

    await auth.initialize();

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.credentials).toBe('include');
  });
});

describe('AuthClient storage', () => {
  /**
   * The access token is in memory and nowhere a script can read it back after a
   * reload. Asserted on the storage APIs rather than on one key, which a rename
   * would slip past.
   */
  it('never writes localStorage, sessionStorage, or document.cookie', async () => {
    const localSet = vi.fn();
    const localGet = vi.fn(() => null);
    const sessionSet = vi.fn();
    const sessionGet = vi.fn(() => null);
    const cookieSet = vi.fn();

    vi.stubGlobal('localStorage', {
      getItem: localGet,
      setItem: localSet,
      removeItem: vi.fn(),
    });
    vi.stubGlobal('sessionStorage', {
      getItem: sessionGet,
      setItem: sessionSet,
      removeItem: vi.fn(),
    });
    const documentStub = {} as { cookie: string };
    Object.defineProperty(documentStub, 'cookie', {
      get: () => '',
      set: cookieSet,
      configurable: true,
    });
    vi.stubGlobal('document', documentStub);

    try {
      const fetchMock = routedFetch({
        '/api/auth/login': () =>
          jsonResponse({ access_token: A1, expires_in: 600 }),
        '/api/auth/refresh': () =>
          jsonResponse({ access_token: A2, expires_in: 600 }),
        '/api/auth/logout': () => new Response(null, { status: 204 }),
      });
      const auth = authWith(fetchMock);

      await auth.login({ email: 'a@b.test', password: 'pw' });
      expect(auth.getAccessToken()).toBe(A1);
      await auth.refresh();
      expect(auth.getAccessToken()).toBe(A2);
      await auth.logout();

      expect(localSet).not.toHaveBeenCalled();
      expect(sessionSet).not.toHaveBeenCalled();
      expect(sessionGet).not.toHaveBeenCalled();
      expect(cookieSet).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('loses the token on a new instance, which a reload simulates', async () => {
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        jsonResponse({ access_token: A1, expires_in: 600 }),
    });
    const auth = authWith(fetchMock);
    await auth.login({ email: 'a@b.test', password: 'pw' });
    expect(auth.getAccessToken()).toBe(A1);

    const reloaded = authWith(fetchMock);
    expect(reloaded.getAccessToken()).toBeNull();
  });
});

describe('AuthClient.initialize', () => {
  it('signs the user in from a valid cookie with no login screen', async () => {
    const fetchMock = routedFetch({
      '/api/auth/refresh': () =>
        jsonResponse({ access_token: A1, expires_in: 600 }),
    });
    const auth = authWith(fetchMock, {
      loadUser: () => Promise.resolve(ALICE),
    });

    await expect(auth.initialize()).resolves.toEqual(ALICE);
    expect(auth.getState().status).toBe('authenticated');
    expect(auth.getState().hasAccessToken).toBe(true);
    expect(auth.getAccessToken()).toBe(A1);
  });

  it('renders anonymous when there is no cookie', async () => {
    const fetchMock = routedFetch({
      '/api/auth/refresh': () => envelope(401, 'INVALID_TOKEN'),
    });
    const auth = authWith(fetchMock);

    await expect(auth.initialize()).resolves.toBeNull();
    expect(auth.getState().status).toBe('anonymous');
    expect(auth.getState().error).toBeNull();
  });

  it('does not fire onSessionEnded for a first time visitor', async () => {
    const onSessionEnded = vi.fn();
    const fetchMock = routedFetch({
      '/api/auth/refresh': () => envelope(401, 'INVALID_TOKEN'),
    });
    const auth = authWith(fetchMock, { onSessionEnded });

    await auth.initialize();
    expect(onSessionEnded).not.toHaveBeenCalled();
  });

  it('shares one request between concurrent calls', async () => {
    const gate = deferred<Response>();
    const fetchMock = vi.fn(() => gate.promise);
    const auth = authWith(fetchMock);

    const all = Promise.all([
      auth.initialize(),
      auth.initialize(),
      auth.initialize(),
    ]);
    gate.resolve(jsonResponse({ access_token: A1, expires_in: 600 }));
    await all;

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not retry the refresh call', async () => {
    const fetchMock = routedFetch({
      '/api/auth/refresh': () => envelope(500, 'INTERNAL_ERROR'),
    });
    const auth = authWith(fetchMock, {
      clientOptions: { fetch: fetchMock, retries: 5 },
    });

    await auth.initialize();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('AuthClient.refresh single flight', () => {
  it('makes one request for many concurrent callers', async () => {
    const gate = deferred<Response>();
    const fetchMock = vi.fn(() => gate.promise);
    const auth = authWith(fetchMock);

    const calls = Array.from({ length: 10 }, () => auth.refresh());
    gate.resolve(jsonResponse({ access_token: A1, expires_in: 600 }));
    const tokens = await Promise.all(calls);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(tokens).toEqual(Array.from({ length: 10 }, () => A1));
  });

  it('starts a fresh request once the first has settled', async () => {
    let n = 0;
    const fetchMock = routedFetch({
      '/api/auth/refresh': () => {
        n += 1;
        return jsonResponse({
          access_token: stubAccessToken('user-1', `a${String(n)}`),
          expires_in: 600,
        });
      },
    });
    const auth = authWith(fetchMock);

    await expect(auth.refresh()).resolves.toBe(A1);
    await expect(auth.refresh()).resolves.toBe(A2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('shares the failure too, rather than each caller retrying', async () => {
    const gate = deferred<Response>();
    const fetchMock = vi.fn(() => gate.promise);
    const auth = authWith(fetchMock);

    const calls = Array.from({ length: 5 }, () => auth.refresh());
    gate.resolve(envelope(401, 'SESSION_REVOKED'));
    const results = await Promise.all(calls);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(results).toEqual([null, null, null, null, null]);
  });
});

describe('AuthClient refresh failure', () => {
  it('clears the token and the state, and emits logged out', async () => {
    const onSessionEnded = vi.fn();
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        jsonResponse({ access_token: A1, expires_in: 600 }),
      '/api/auth/refresh': () => envelope(401, 'SESSION_REVOKED'),
    });
    const auth = authWith(fetchMock, {
      onSessionEnded,
      loadUser: () => Promise.resolve(ALICE),
    });
    const seen: AuthState<User>[] = [];
    auth.subscribe((state) => seen.push(state));

    await auth.login({ email: 'a@b.test', password: 'pw' });
    expect(auth.getState().status).toBe('authenticated');

    await expect(auth.refresh()).resolves.toBeNull();

    expect(auth.getAccessToken()).toBeNull();
    const { sessionEnded, ...rest } = auth.getState();
    expect(sessionEnded).toBeInstanceOf(AuthSessionEndedError);
    expect(rest).toEqual({
      status: 'anonymous',
      user: null,
      hasAccessToken: false,
      error: null,
      pendingMfa: null,
      retryAt: null,
      signOutUnconfirmed: false,
      settled: true,
    });
    expect(seen.at(-1)?.status).toBe('anonymous');

    expect(onSessionEnded).toHaveBeenCalledTimes(1);
    const ended = onSessionEnded.mock.calls[0]?.[0] as AuthSessionEndedError;
    expect(ended).toBeInstanceOf(AuthSessionEndedError);
    expect(ended.reason).toBe('refresh-failed');
    expect(ended.code).toBe('SESSION_REVOKED');
  });

  it('emits logged out once for a burst of concurrent refreshes', async () => {
    const onSessionEnded = vi.fn();
    const gate = deferred<Response>();
    const fetchMock = vi.fn(() => gate.promise);
    const auth = authWith(fetchMock, {
      onSessionEnded,
    });

    const calls = Array.from({ length: 6 }, () => auth.refresh());
    gate.resolve(envelope(401, 'SESSION_REVOKED'));
    await Promise.all(calls);

    expect(onSessionEnded).toHaveBeenCalledTimes(1);
  });

  it('records a server error, which says nothing about the session', async () => {
    const fetchMock = routedFetch({
      '/api/auth/refresh': () => envelope(500, 'INTERNAL_ERROR', 'Boom.'),
    });
    const auth = authWith(fetchMock);

    await expect(auth.refresh()).resolves.toBeNull();
    expect(auth.getState().error).toBeInstanceOf(AuthSessionEndedError);
  });

  it('treats a refresh response with no token as a failure', async () => {
    const fetchMock = routedFetch({
      '/api/auth/refresh': () => jsonResponse({ expires_in: 600 }),
    });
    const auth = authWith(fetchMock);

    await expect(auth.refresh()).resolves.toBeNull();
    expect(auth.getAccessToken()).toBeNull();
    expect(auth.getState().status).toBe('anonymous');
  });
});

describe('AuthClient.login', () => {
  it('holds the token in memory and reports the lifetime', async () => {
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        jsonResponse({ access_token: A1, expires_in: 600 }),
    });
    const auth = authWith(fetchMock, {
      loadUser: () => Promise.resolve(ALICE),
    });

    const outcome = await auth.login({ email: 'a@b.test', password: 'pw' });

    expect(outcome).toEqual({
      mfaRequired: false,
      user: ALICE,
      expiresIn: 600,
    });
    expect(auth.getAccessToken()).toBe(A1);
  });

  it('gives loadUser a client that sends the session token', async () => {
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        jsonResponse({ access_token: A1, expires_in: 600 }),
      '/api/users/me': () => jsonResponse(ALICE),
    });
    const auth = authWith(fetchMock, {
      loadUser: (client) =>
        client.get('/api/users/me', { parse: parseUser }).then((r) => r.data),
    });

    await auth.login({ email: 'a@b.test', password: 'pw' });

    expect(bearerFor(fetchMock, '/api/users/me')).toBe(`Bearer ${A1}`);
  });

  it('gives loadUser the token the latest refresh minted', async () => {
    const fetchMock = routedFetch({
      '/api/auth/refresh': () =>
        jsonResponse({ access_token: A2, expires_in: 600 }),
      '/api/users/me': () => jsonResponse(ALICE),
    });
    const auth = authWith(fetchMock, {
      loadUser: (client) =>
        client.get('/api/users/me', { parse: parseUser }).then((r) => r.data),
    });

    await auth.initialize();

    expect(bearerFor(fetchMock, '/api/users/me')).toBe(`Bearer ${A2}`);
  });

  it('does not replay its own refresh through a refresh on 401', async () => {
    const fetchMock = routedFetch({
      '/api/auth/refresh': () => envelope(401, 'token_expired'),
    });
    const auth = authWith(fetchMock);

    await auth.initialize();

    expect(callsTo(fetchMock, '/api/auth/refresh')).toHaveLength(1);
    expect(auth.getState().status).toBe('anonymous');
  });

  it('uses a user embedded in the response without a second call', async () => {
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        jsonResponse({ access_token: A1, expires_in: 600, user: ALICE }),
    });
    const loadUser = vi.fn(() => Promise.resolve(ALICE));
    const auth = authWith(fetchMock, { loadUser });

    await auth.login({ email: 'a@b.test', password: 'pw' });
    expect(loadUser).not.toHaveBeenCalled();
  });

  it('returns the MFA challenge rather than a token on the first leg', async () => {
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        jsonResponse({
          mfa_required: true,
          mfa_ticket: 'tkt',
          factors: ['totp', 'webauthn'],
        }),
    });
    const auth = authWith(fetchMock);

    const outcome = await auth.login({ email: 'a@b.test', password: 'pw' });

    expect(outcome).toEqual({
      mfaRequired: true,
      ticket: 'tkt',
      factors: ['totp', 'webauthn'],
    });
    expect(auth.getAccessToken()).toBeNull();
    expect(auth.getState().status).toBe('anonymous');
    expect(auth.getState().pendingMfa).toEqual({
      ticket: 'tkt',
      factors: ['totp', 'webauthn'],
    });
  });

  it('completes the second leg with a TOTP code', async () => {
    const fetchMock = routedFetch({
      '/api/auth/login/totp': () =>
        jsonResponse({ access_token: A2, expires_in: 600, user: ALICE }),
    });
    const auth = authWith(fetchMock);

    const outcome = await auth.completeTotp({ ticket: 'tkt', code: '123456' });

    expect(outcome).toEqual({
      mfaRequired: false,
      user: ALICE,
      expiresIn: 600,
    });
    expect(auth.getAccessToken()).toBe(A2);
    expect(auth.getState().pendingMfa).toBeNull();
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(JSON.parse(init.body as string)).toEqual({
      mfa_ticket: 'tkt',
      code: '123456',
    });
  });

  it('rejects a failed login and records the error', async () => {
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        envelope(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.'),
    });
    const auth = authWith(fetchMock);

    await expect(
      auth.login({ email: 'a@b.test', password: 'wrong' })
    ).rejects.toBeInstanceOf(ApiError);
    expect(auth.getState().status).toBe('anonymous');
    expect(auth.getState().error).toBeInstanceOf(Error);
  });

  it('does not retry a failed login', async () => {
    const fetchMock = routedFetch({
      '/api/auth/login': () => envelope(429, 'RATE_LIMITED'),
    });
    const auth = authWith(fetchMock, {
      clientOptions: { fetch: fetchMock, retries: 3 },
    });

    await expect(
      auth.login({ email: 'a@b.test', password: 'pw' })
    ).rejects.toBeInstanceOf(ApiError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('keeps the session when loadUser fails', async () => {
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        jsonResponse({ access_token: A1, expires_in: 600 }),
    });
    const auth = authWith(fetchMock, {
      loadUser: () => Promise.reject(new Error('profile down')),
    });

    const outcome = await auth.login({ email: 'a@b.test', password: 'pw' });

    expect(outcome.mfaRequired).toBe(false);
    expect(auth.getAccessToken()).toBe(A1);
    expect(auth.getState().status).toBe('authenticated');
    expect(auth.getState().user).toBeNull();
    expect(auth.getState().error?.message).toBe('profile down');
  });
});

describe('AuthClient.logout', () => {
  it('calls the backend, clears memory, and emits logged out', async () => {
    const onSessionEnded = vi.fn();
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        jsonResponse({ access_token: A1, expires_in: 600 }),
      '/api/auth/logout': () => new Response(null, { status: 204 }),
    });
    const auth = authWith(fetchMock, {
      onSessionEnded,
      loadUser: () => Promise.resolve(ALICE),
    });

    await auth.login({ email: 'a@b.test', password: 'pw' });
    await auth.logout();

    const logoutCall = fetchMock.mock.calls.find((call) =>
      String(call[0]).includes('/api/auth/logout')
    );
    expect(logoutCall).toBeDefined();
    const headers = new Headers((logoutCall?.[1] as RequestInit).headers);
    expect(headers.get('authorization')).toBe(`Bearer ${A1}`);

    expect(auth.getAccessToken()).toBeNull();
    expect(auth.getState().status).toBe('anonymous');
    expect(auth.getState().user).toBeNull();
    expect(onSessionEnded).toHaveBeenCalledTimes(1);
    expect(
      (onSessionEnded.mock.calls[0]?.[0] as AuthSessionEndedError).reason
    ).toBe('logged-out');
  });

  it('ends the local session even when the server call fails', async () => {
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        jsonResponse({ access_token: A1, expires_in: 600 }),
      '/api/auth/logout': () => new Error('network down'),
    });
    const auth = authWith(fetchMock);

    await auth.login({ email: 'a@b.test', password: 'pw' });
    await expect(auth.logout()).resolves.toBe('unconfirmed');

    expect(auth.getAccessToken()).toBeNull();
    expect(auth.getState().status).toBe('anonymous');
  });

  it('signs out everywhere on request', async () => {
    const fetchMock = routedFetch({
      '/api/auth/logout-all': () => new Response(null, { status: 204 }),
    });
    const auth = authWith(fetchMock);

    await auth.logout({ everywhere: true });

    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(
      '/api/auth/logout-all'
    );
  });
});

describe('AuthClient.setUser', () => {
  it('writes the user with no request and no token change', async () => {
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        jsonResponse({ access_token: A1, expires_in: 600 }),
    });
    const auth = authWith(fetchMock, {
      loadUser: () => Promise.resolve(ALICE),
    });

    await auth.login({ email: 'a@b.test', password: 'pw' });
    const callsBefore = fetchMock.mock.calls.length;

    const renamed: User = { id: 'u_1', email: 'alice+new@example.test' };
    auth.setUser(renamed);

    expect(auth.getState().user).toBe(renamed);
    expect(auth.getAccessToken()).toBe(A1);
    expect(fetchMock.mock.calls.length).toBe(callsBefore);
  });

  it('notifies subscribers', async () => {
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        jsonResponse({ access_token: A1, expires_in: 600 }),
    });
    const auth = authWith(fetchMock);
    await auth.login({ email: 'a@b.test', password: 'pw' });
    const seen: AuthState<User>[] = [];
    auth.subscribe((state) => seen.push(state));

    auth.setUser(ALICE);

    expect(seen.at(-1)?.user).toBe(ALICE);
  });

  it('does not promote an anonymous client to authenticated', () => {
    const auth = authWith(routedFetch({}));

    auth.setUser(ALICE);

    expect(auth.getState().user).toBe(ALICE);
    expect(auth.getState().status).toBe('unknown');
    expect(auth.getState().hasAccessToken).toBe(false);
  });
});

describe('AuthClient.signUp', () => {
  it('adopts an issued session without spending a refresh', async () => {
    const fetchMock = routedFetch({
      '/api/auth/register': () =>
        jsonResponse({ access_token: A1, expires_in: 600, user: ALICE }),
    });
    const auth = authWith(fetchMock);

    await expect(
      auth.signUp({ email: 'a@b.test', password: 'pw' })
    ).resolves.toEqual({ signedIn: true, user: ALICE, expiresIn: 600 });

    expect(auth.getAccessToken()).toBe(A1);
    expect(auth.getState().status).toBe('authenticated');
    expect(callsTo(fetchMock, '/api/auth/refresh')).toHaveLength(0);
  });

  it('loads the user when the answer embeds none', async () => {
    const fetchMock = routedFetch({
      '/api/auth/register': () =>
        jsonResponse({ access_token: A1, expires_in: 600 }),
    });
    const auth = authWith(fetchMock, {
      loadUser: () => Promise.resolve(ALICE),
    });

    await expect(
      auth.signUp({ email: 'a@b.test', password: 'pw' })
    ).resolves.toEqual({ signedIn: true, user: ALICE, expiresIn: 600 });
  });

  it('reports no session on the neutral answer', async () => {
    const fetchMock = routedFetch({
      '/api/auth/register': () => jsonResponse({ registered: true }),
    });
    const auth = authWith(fetchMock);

    await expect(
      auth.signUp({ email: 'a@b.test', password: 'pw' })
    ).resolves.toEqual({ signedIn: false });

    expect(auth.getAccessToken()).toBeNull();
    expect(auth.getState().status).not.toBe('authenticated');
  });

  it('rejects a refused registration and holds no session', async () => {
    const fetchMock = routedFetch({
      '/api/auth/register': () => envelope(422, 'PASSWORD_REJECTED'),
    });
    const auth = authWith(fetchMock);

    await expect(
      auth.signUp({ email: 'a@b.test', password: 'pw' })
    ).rejects.toThrow();

    expect(auth.getAccessToken()).toBeNull();
  });
});

describe('AuthClient.refreshSession', () => {
  it('rotates the token before re-reading the user', async () => {
    const BOB: User = { id: 'u_1', email: 'bob@example.test' };
    const tokensSeenByLoad: (string | null)[] = [];
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        jsonResponse({ access_token: A1, expires_in: 600 }),
      '/api/auth/refresh': () =>
        jsonResponse({ access_token: A2, expires_in: 600 }),
    });
    const auth: AuthClient<User> = authWith(fetchMock, {
      loadUser: () => {
        tokensSeenByLoad.push(auth.getAccessToken());
        return Promise.resolve(tokensSeenByLoad.length === 1 ? ALICE : BOB);
      },
    });
    await auth.login({ email: 'a@b.test', password: 'pw' });

    await expect(auth.refreshSession()).resolves.toBe(BOB);

    expect(tokensSeenByLoad).toEqual([A1, A2]);
    expect(auth.getState().user).toBe(BOB);
  });

  it('sends nothing and ends nothing when no session is held', async () => {
    const onSessionEnded = vi.fn();
    const loadUser = vi.fn(() => Promise.resolve(ALICE));
    const fetchMock = routedFetch({});
    const auth = authWith(fetchMock, { loadUser, onSessionEnded });

    await expect(auth.refreshSession()).resolves.toBeNull();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(loadUser).not.toHaveBeenCalled();
    expect(onSessionEnded).not.toHaveBeenCalled();
  });

  it('skips the re-read when the rotation fails', async () => {
    let loads = 0;
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        jsonResponse({ access_token: A1, expires_in: 600 }),
      '/api/auth/refresh': () => envelope(401, 'REFRESH_INVALID'),
    });
    const auth = authWith(fetchMock, {
      loadUser: () => {
        loads += 1;
        return Promise.resolve(ALICE);
      },
    });
    await auth.login({ email: 'a@b.test', password: 'pw' });

    await expect(auth.refreshSession()).resolves.toBeNull();

    expect(loads).toBe(1);
  });
});

describe('AuthClient.reloadUser', () => {
  it('re-reads the user without touching the refresh route', async () => {
    const BOB: User = { id: 'u_1', email: 'bob@example.test' };
    let loads = 0;
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        jsonResponse({ access_token: A1, expires_in: 600 }),
    });
    const auth = authWith(fetchMock, {
      loadUser: () => {
        loads += 1;
        return Promise.resolve(loads === 1 ? ALICE : BOB);
      },
    });

    await auth.login({ email: 'a@b.test', password: 'pw' });
    expect(auth.getState().user).toBe(ALICE);

    await expect(auth.reloadUser()).resolves.toBe(BOB);

    expect(auth.getState().user).toBe(BOB);
    expect(auth.getAccessToken()).toBe(A1);
    expect(
      fetchMock.mock.calls.filter((call) =>
        String(call[0]).includes('/api/auth/refresh')
      )
    ).toHaveLength(0);
  });

  it('returns the current user when no loadUser was configured', async () => {
    const auth = authWith(routedFetch({}));
    auth.setUser(ALICE);

    await expect(auth.reloadUser()).resolves.toBe(ALICE);
  });

  it('clears the error a previous failure left behind', async () => {
    let loads = 0;
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        jsonResponse({ access_token: A1, expires_in: 600 }),
    });
    const auth = authWith(fetchMock, {
      loadUser: () => {
        loads += 1;
        return loads === 1
          ? Promise.reject(new Error('profile route down'))
          : Promise.resolve(ALICE);
      },
    });

    await auth.login({ email: 'a@b.test', password: 'pw' });
    expect(auth.getState().error?.message).toBe('profile route down');

    await auth.reloadUser();

    expect(auth.getState().error).toBeNull();
    expect(auth.getState().user).toBe(ALICE);
  });

  it('ends the session on a 401, the way a failed refresh does', async () => {
    const onSessionEnded = vi.fn();
    let loads = 0;
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        jsonResponse({ access_token: A1, expires_in: 600 }),
      '/users/me': () => envelope(401, 'INVALID_TOKEN', 'Token is dead.'),
    });
    const auth = authWith(fetchMock, {
      onSessionEnded,
      loadUser: (client) => {
        loads += 1;
        if (loads === 1) {
          return Promise.resolve(ALICE);
        }
        return client
          .get('/users/me', { parse: parseUser })
          .then((r) => r.data);
      },
    });

    await auth.login({ email: 'a@b.test', password: 'pw' });
    expect(auth.getState().status).toBe('authenticated');

    await expect(auth.reloadUser()).resolves.toBeNull();

    const state = auth.getState();
    expect(state.status).toBe('anonymous');
    expect(state.user).toBeNull();
    expect(state.hasAccessToken).toBe(false);
    expect(auth.getAccessToken()).toBeNull();
    expect(state.error).toBeNull();
    expect(state.sessionEnded).toBeInstanceOf(AuthSessionEndedError);
    expect(state.sessionEnded?.code).toBe('INVALID_TOKEN');
    expect(onSessionEnded).toHaveBeenCalledTimes(1);
  });

  it('keeps the session on a non 401 failure and records the error', async () => {
    const onSessionEnded = vi.fn();
    let loads = 0;
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        jsonResponse({ access_token: A1, expires_in: 600 }),
    });
    const auth = authWith(fetchMock, {
      onSessionEnded,
      loadUser: () => {
        loads += 1;
        return loads === 1
          ? Promise.resolve(ALICE)
          : Promise.reject(new Error('profile route down'));
      },
    });

    await auth.login({ email: 'a@b.test', password: 'pw' });

    await expect(auth.reloadUser()).resolves.toBe(ALICE);

    const state = auth.getState();
    expect(state.status).toBe('authenticated');
    expect(state.user).toBe(ALICE);
    expect(auth.getAccessToken()).toBe(A1);
    expect(state.error?.message).toBe('profile route down');
    expect(state.sessionEnded).toBeNull();
    expect(onSessionEnded).not.toHaveBeenCalled();
  });
});

describe('AuthClient sessionEnded', () => {
  it('records an ordinary 401 expiry while leaving error null', async () => {
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        jsonResponse({ access_token: A1, expires_in: 600 }),
      '/api/auth/refresh': () => envelope(401, 'TOKEN_EXPIRED', 'Expired.'),
    });
    const auth = authWith(fetchMock);

    await auth.login({ email: 'a@b.test', password: 'pw' });
    expect(auth.getState().sessionEnded).toBeNull();

    await auth.refresh();

    const state = auth.getState();
    expect(state.error).toBeNull();
    expect(state.sessionEnded).toBeInstanceOf(AuthSessionEndedError);
    expect(state.sessionEnded?.reason).toBe('refresh-failed');
    expect(state.sessionEnded?.code).toBe('TOKEN_EXPIRED');
  });

  it('records a non 401 failure in both error and sessionEnded', async () => {
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        jsonResponse({ access_token: A1, expires_in: 600 }),
      '/api/auth/refresh': () => envelope(500, 'INVALID_TOKEN', 'Exploded.'),
    });
    const auth = authWith(fetchMock);

    await auth.login({ email: 'a@b.test', password: 'pw' });
    await auth.refresh();

    const state = auth.getState();
    expect(state.error).toBeInstanceOf(AuthSessionEndedError);
    expect(state.sessionEnded).toBe(state.error);
  });

  it('records a logout', async () => {
    const fetchMock = routedFetch({
      '/api/auth/logout': () => new Response(null, { status: 204 }),
    });
    const auth = authWith(fetchMock);

    await auth.logout();

    expect(auth.getState().sessionEnded?.reason).toBe('logged-out');
  });

  it('stays null when the startup refresh found no cookie', async () => {
    const fetchMock = routedFetch({
      '/api/auth/refresh': () => envelope(401, 'INVALID_TOKEN', 'No session.'),
    });
    const auth = authWith(fetchMock);

    await auth.initialize();

    expect(auth.getState().status).toBe('anonymous');
    expect(auth.getState().sessionEnded).toBeNull();
  });

  it('is cleared by a later successful login', async () => {
    const fetchMock = routedFetch({
      '/api/auth/logout': () => new Response(null, { status: 204 }),
      '/api/auth/login': () =>
        jsonResponse({ access_token: A2, expires_in: 600 }),
    });
    const auth = authWith(fetchMock, {
      loadUser: () => Promise.resolve(ALICE),
    });

    await auth.logout();
    expect(auth.getState().sessionEnded).not.toBeNull();

    await auth.login({ email: 'a@b.test', password: 'pw' });

    expect(auth.getState().status).toBe('authenticated');
    expect(auth.getState().sessionEnded).toBeNull();
  });

  it('is cleared by a later successful initialize', async () => {
    const answers = [
      jsonResponse({ access_token: A2, expires_in: 600 }),
      new Response(null, { status: 401 }),
    ];
    const fetchMock = routedFetch({
      '/api/auth/refresh': () =>
        answers.shift() ?? jsonResponse({ access_token: A2, expires_in: 600 }),
    });
    const auth = authWith(fetchMock);

    await auth.initialize();
    await auth.refresh();
    expect(auth.getState().sessionEnded).not.toBeNull();

    await auth.initialize();

    expect(auth.getState().status).toBe('authenticated');
    expect(auth.getState().sessionEnded).toBeNull();
  });

  it('survives a failed login, which ends nothing', async () => {
    const fetchMock = routedFetch({
      '/api/auth/login': (call) =>
        call === 0
          ? jsonResponse({ access_token: A1, expires_in: 600 })
          : envelope(401, 'INVALID_CREDENTIALS', 'Wrong.'),
      '/api/auth/refresh': () => envelope(401, 'TOKEN_EXPIRED', 'Expired.'),
    });
    const auth = authWith(fetchMock);

    await auth.login({ email: 'a@b.test', password: 'pw' });
    await auth.refresh();
    const ended = auth.getState().sessionEnded;
    expect(ended).not.toBeNull();

    await expect(
      auth.login({ email: 'a@b.test', password: 'wrong' })
    ).rejects.toThrow();

    expect(auth.getState().sessionEnded).toBe(ended);
  });
});

describe('AuthClient proactive refresh', () => {
  it('schedules a refresh at 80 percent of the lifetime', async () => {
    const scheduled: { handler: () => void; ms: number }[] = [];
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        jsonResponse({ access_token: A1, expires_in: 600 }),
      '/api/auth/refresh': () =>
        jsonResponse({ access_token: A2, expires_in: 600 }),
    });
    const auth = authWith(fetchMock, {
      disableProactiveRefresh: false,
      setTimeoutImpl: (handler, ms) => {
        scheduled.push({ handler, ms });
        return inertHandle();
      },
      clearTimeoutImpl: () => undefined,
    });

    await auth.login({ email: 'a@b.test', password: 'pw' });

    expect(scheduled.at(-1)?.ms).toBe(480_000);

    scheduled.at(-1)?.handler();
    await vi.waitFor(() => {
      expect(auth.getAccessToken()).toBe(A2);
    });
  });

  it('honours a custom ratio', async () => {
    const scheduled: number[] = [];
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        jsonResponse({ access_token: A1, expires_in: 1000 }),
    });
    const auth = authWith(fetchMock, {
      disableProactiveRefresh: false,
      proactiveRefreshRatio: 0.5,
      setTimeoutImpl: (_handler, ms) => {
        scheduled.push(ms);
        return inertHandle();
      },
      clearTimeoutImpl: () => undefined,
    });

    await auth.login({ email: 'a@b.test', password: 'pw' });
    expect(scheduled.at(-1)).toBe(500_000);
  });

  it('schedules nothing when the server sent no lifetime', async () => {
    const scheduled: number[] = [];
    const fetchMock = routedFetch({
      '/api/auth/login': () => jsonResponse({ access_token: A1 }),
    });
    const auth = authWith(fetchMock, {
      disableProactiveRefresh: false,
      setTimeoutImpl: (_handler, ms) => {
        scheduled.push(ms);
        return inertHandle();
      },
      clearTimeoutImpl: () => undefined,
    });

    await auth.login({ email: 'a@b.test', password: 'pw' });
    expect(scheduled).toEqual([]);
  });

  it('cancels the timer on logout and on dispose', async () => {
    const armed: TimerHandle[] = [];
    const cleared: TimerHandle[] = [];
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        jsonResponse({ access_token: A1, expires_in: 600 }),
      '/api/auth/logout': () => new Response(null, { status: 204 }),
    });
    const auth = authWith(fetchMock, {
      disableProactiveRefresh: false,
      setTimeoutImpl: () => {
        const handle = inertHandle();
        armed.push(handle);
        return handle;
      },
      clearTimeoutImpl: (handle) => cleared.push(handle),
    });

    await auth.login({ email: 'a@b.test', password: 'pw' });
    await auth.logout();
    expect(armed).toHaveLength(1);
    expect(cleared).toContain(armed[0]);

    auth.dispose();
    expect(auth.getState().status).toBe('anonymous');
  });

  it('clears the global timer it armed when none is injected', async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = routedFetch({
        '/api/auth/login': () =>
          jsonResponse({ access_token: A1, expires_in: 600 }),
        '/api/auth/logout': () => new Response(null, { status: 204 }),
      });
      const auth = authWith(fetchMock, { disableProactiveRefresh: false });

      await auth.login({ email: 'a@b.test', password: 'pw' });
      expect(vi.getTimerCount()).toBe(1);

      await auth.logout();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('AuthClient parseUser', () => {
  it('takes the embedded user the parser accepts', async () => {
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        jsonResponse({ access_token: A1, expires_in: 600, user: ALICE }),
    });
    const auth = authWith(fetchMock);

    const outcome = await auth.login({ email: 'a@b.test', password: 'pw' });

    expect(outcome).toMatchObject({ mfaRequired: false, user: ALICE });
    expect(auth.getState().user).toEqual(ALICE);
  });

  it('records a rejected embedded user without ending the session', async () => {
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        jsonResponse({
          access_token: A1,
          expires_in: 600,
          user: { id: 7, secret: 'embedded-secret' },
        }),
    });
    const auth = authWith(fetchMock);

    await auth.login({ email: 'a@b.test', password: 'pw' });

    const state = auth.getState();
    expect(state.status).toBe('authenticated');
    expect(state.user).toBeNull();
    expect(state.error).toBeInstanceOf(ApiResponseValidationError);
    expect(state.error?.message).not.toContain('embedded-secret');
  });

  it('falls back to loadUser when the embedded user is rejected', async () => {
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        jsonResponse({ access_token: A1, expires_in: 600, user: 'bogus' }),
    });
    const auth = authWith(fetchMock, {
      loadUser: () => Promise.resolve(ALICE),
    });

    await auth.login({ email: 'a@b.test', password: 'pw' });

    expect(auth.getState().user).toEqual(ALICE);
    expect(auth.getState().error).toBeNull();
  });

  it('keeps the embedded user as sent on an untyped client', async () => {
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        jsonResponse({ access_token: A1, expires_in: 600, user: ALICE }),
    });
    const auth = createAuthClient({
      baseUrl: 'https://api.example.test',
      disableProactiveRefresh: true,
      clientOptions: { fetch: fetchMock, retries: 0 },
    });

    await auth.login({ email: 'a@b.test', password: 'pw' });

    expectTypeOf(auth.getState().user).toEqualTypeOf<unknown>();
    expect(auth.getState().user).toEqual(ALICE);
  });
});

interface Boot {
  workspaces: string[];
}

/**
 * Narrows test boot data.
 *
 * @param value - The untyped boot data.
 * @returns The boot data.
 * @throws Error when the value is not boot data.
 */
function parseBoot(value: unknown): Boot {
  if (
    typeof value === 'object' &&
    value !== null &&
    'workspaces' in value &&
    Array.isArray(value.workspaces) &&
    value.workspaces.every(
      (entry): entry is string => typeof entry === 'string'
    )
  ) {
    return { workspaces: value.workspaces };
  }
  throw new Error('not boot data');
}

const BOOT: Boot = { workspaces: ['w_1', 'w_2'] };

describe('AuthClient startup embedded user', () => {
  it('takes the user the startup refresh embeds without calling loadUser', async () => {
    const loadUser = vi.fn(() => Promise.resolve(ALICE));
    const fetchMock = routedFetch({
      '/api/auth/refresh': () =>
        jsonResponse({ access_token: A1, expires_in: 600, user: ALICE }),
    });
    const auth = authWith(fetchMock, { loadUser });

    await expect(auth.initialize()).resolves.toEqual(ALICE);
    expect(loadUser).not.toHaveBeenCalled();
    expect(auth.getState().user).toEqual(ALICE);
  });

  it('falls back to loadUser when the startup refresh embeds no user', async () => {
    const loadUser = vi.fn(() => Promise.resolve(ALICE));
    const fetchMock = routedFetch({
      '/api/auth/refresh': () =>
        jsonResponse({ access_token: A1, expires_in: 600 }),
    });
    const auth = authWith(fetchMock, { loadUser });

    await auth.initialize();
    expect(loadUser).toHaveBeenCalledTimes(1);
    expect(auth.getState().user).toEqual(ALICE);
  });
});

describe('AuthClient boot data', () => {
  it('hands the startup refresh boot data to onBoot before authenticating', async () => {
    const seen: { boot: Boot; status: string }[] = [];
    const fetchMock = routedFetch({
      '/api/auth/refresh': () =>
        jsonResponse({
          access_token: A1,
          expires_in: 600,
          user: ALICE,
          boot: BOOT,
        }),
    });
    const auth: AuthClient<User> = authWith(fetchMock, {
      bootData: receiveBootData({
        parse: parseBoot,
        onBoot: (boot) => {
          expectTypeOf(boot).toEqualTypeOf<Boot>();
          seen.push({ boot, status: auth.getState().status });
        },
      }),
    });

    await auth.initialize();

    expect(seen).toEqual([{ boot: BOOT, status: 'loading' }]);
    expect(auth.getState().status).toBe('authenticated');
  });

  it('hands over only the boot field, never the token', async () => {
    const onBoot = vi.fn();
    const fetchMock = routedFetch({
      '/api/auth/refresh': () =>
        jsonResponse({ access_token: A1, expires_in: 600, boot: BOOT }),
    });
    const auth = authWith(fetchMock, {
      bootData: receiveBootData({ parse: (value) => value, onBoot }),
    });

    await auth.initialize();

    expect(onBoot).toHaveBeenCalledTimes(1);
    expect(onBoot).toHaveBeenCalledWith(BOOT);
    expect(JSON.stringify(onBoot.mock.calls)).not.toContain(A1);
  });

  it('delivers boot data a login response embeds', async () => {
    const onBoot = vi.fn();
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        jsonResponse({
          access_token: A1,
          expires_in: 600,
          user: ALICE,
          boot: BOOT,
        }),
    });
    const auth = authWith(fetchMock, {
      bootData: receiveBootData({ parse: parseBoot, onBoot }),
    });

    await auth.login({ email: 'a@b.test', password: 'pw' });

    expect(onBoot).toHaveBeenCalledWith(BOOT);
  });

  it('calls nothing when the response carries no boot data', async () => {
    const onBoot = vi.fn();
    const onError = vi.fn();
    const fetchMock = routedFetch({
      '/api/auth/refresh': () =>
        jsonResponse({ access_token: A1, expires_in: 600, boot: null }),
    });
    const auth = authWith(fetchMock, {
      bootData: receiveBootData({ parse: parseBoot, onBoot, onError }),
    });

    await auth.initialize();

    expect(onBoot).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it('reports rejected boot data without leaking it or ending the session', async () => {
    const onBoot = vi.fn();
    const onError = vi.fn();
    const fetchMock = routedFetch({
      '/api/auth/refresh': () =>
        jsonResponse({
          access_token: A1,
          expires_in: 600,
          user: ALICE,
          boot: { workspaces: 'boot-secret' },
        }),
    });
    const auth = authWith(fetchMock, {
      bootData: receiveBootData({ parse: parseBoot, onBoot, onError }),
    });

    await expect(auth.initialize()).resolves.toEqual(ALICE);

    expect(onBoot).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(1);
    const reported: unknown = onError.mock.calls[0]?.[0];
    expect(reported).toBeInstanceOf(ApiResponseValidationError);
    expect(reported instanceof Error ? reported.message : '').not.toContain(
      'boot-secret'
    );
    expect(auth.getState().status).toBe('authenticated');
    expect(auth.getState().error).toBeNull();
  });

  it('keeps the session when onBoot throws', async () => {
    const onError = vi.fn();
    const fetchMock = routedFetch({
      '/api/auth/refresh': () =>
        jsonResponse({ access_token: A1, expires_in: 600, boot: BOOT }),
    });
    const auth = authWith(fetchMock, {
      bootData: receiveBootData({
        parse: parseBoot,
        onBoot: () => {
          throw new Error('cache seeding failed');
        },
        onError,
      }),
    });

    await auth.initialize();

    expect(onError).toHaveBeenCalledWith(new Error('cache seeding failed'));
    expect(auth.getState().status).toBe('authenticated');
  });

  it('leaves boot data alone on a mid-session refresh', async () => {
    const onBoot = vi.fn();
    const fetchMock = routedFetch({
      '/api/auth/refresh': () =>
        jsonResponse({ access_token: A2, expires_in: 600, boot: BOOT }),
      '/api/auth/login': () =>
        jsonResponse({ access_token: A1, expires_in: 600, user: ALICE }),
    });
    const auth = authWith(fetchMock, {
      bootData: receiveBootData({ parse: parseBoot, onBoot }),
    });
    await auth.login({ email: 'a@b.test', password: 'pw' });

    await expect(auth.refresh()).resolves.toBe(A2);

    expect(onBoot).not.toHaveBeenCalled();
  });

  it('ignores boot data when no receiver was given', async () => {
    const fetchMock = routedFetch({
      '/api/auth/refresh': () =>
        jsonResponse({ access_token: A1, expires_in: 600, boot: BOOT }),
    });
    const auth = authWith(fetchMock, {
      loadUser: () => Promise.resolve(ALICE),
    });

    await expect(auth.initialize()).resolves.toEqual(ALICE);
    expect(auth.getState().error).toBeNull();
  });
});

describe('AuthClient.startOAuth', () => {
  it('navigates to the provider start route', () => {
    const navigate = vi.fn();
    const auth = authWith(routedFetch({}), { navigate });

    auth.startOAuth('google', { returnTo: '/settings', mode: 'link' });

    expect(navigate).toHaveBeenCalledWith(
      'https://api.example.test/api/auth/oauth/google/start?return_to=%2Fsettings&mode=link'
    );
  });

  it('omits the query when nothing was passed', () => {
    const navigate = vi.fn();
    const auth = authWith(routedFetch({}), { navigate });

    auth.startOAuth('github');

    expect(navigate).toHaveBeenCalledWith(
      'https://api.example.test/api/auth/oauth/github/start'
    );
  });
});

describe('AuthClient passkeys', () => {
  it('signs in with a discoverable credential', async () => {
    const webAuthn = {
      create: vi.fn(),
      get: vi.fn(() => Promise.resolve({ id: 'cred_1', type: 'public-key' })),
    };
    const fetchMock = routedFetch({
      '/api/auth/login/passkey/options': () =>
        jsonResponse({
          challenge_id: 'ch_1',
          publicKey: { challenge: 'Y2hhbA', allowCredentials: [] },
        }),
      '/api/auth/login/passkey/verify': () =>
        jsonResponse({ access_token: A1, expires_in: 600, user: ALICE }),
    });
    const auth = authWith(fetchMock, { webAuthn });

    const outcome = await auth.signInWithPasskey();

    expect(outcome).toEqual({
      ok: true,
      kind: 'signed-in',
      user: ALICE,
      expiresIn: 600,
    });
    expect(auth.getAccessToken()).toBe(A1);
  });

  it('registers a passkey against the current session', async () => {
    const webAuthn = {
      create: vi.fn(() =>
        Promise.resolve({ id: 'cred_1', type: 'public-key' })
      ),
      get: vi.fn(),
    };
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        jsonResponse({ access_token: A1, expires_in: 600 }),
      '/api/auth/passkeys/register/options': () =>
        jsonResponse({
          challenge_id: 'ch_1',
          publicKey: { challenge: 'Y2hhbA' },
        }),
      '/api/auth/passkeys/register/verify': () =>
        jsonResponse({
          registered: true,
          passkey: { credential_id: 'cred_1', name: 'Laptop' },
        }),
    });
    const auth = authWith(fetchMock, { webAuthn });

    await auth.login({ email: 'a@b.test', password: 'pw' });
    const outcome = await auth.registerPasskey({ name: 'Laptop' });

    expect(outcome.ok).toBe(true);
    const optionsCall = fetchMock.mock.calls.find((call) =>
      String(call[0]).includes('/passkeys/register/options')
    );
    const headers = new Headers((optionsCall?.[1] as RequestInit).headers);
    expect(headers.get('authorization')).toBe(`Bearer ${A1}`);
  });

  it('refuses to register a passkey with no session', async () => {
    const auth = authWith(routedFetch({}), {
      webAuthn: { create: vi.fn(), get: vi.fn() },
    });

    await expect(auth.registerPasskey()).rejects.toBeInstanceOf(
      AuthSessionEndedError
    );
  });

  it('models a NotSupportedError rather than letting it escape', async () => {
    const webAuthn = {
      create: vi.fn(),
      get: vi.fn(() =>
        Promise.reject(
          new DOMException(
            "Resident credentials or empty 'allowCredentials' lists are not supported at this time.",
            'NotSupportedError'
          )
        )
      ),
    };
    const fetchMock = routedFetch({
      '/api/auth/login/passkey/options': () =>
        jsonResponse({
          challenge_id: 'ch_1',
          publicKey: { challenge: 'Y2hhbA', allowCredentials: [] },
        }),
    });
    const auth = authWith(fetchMock, { webAuthn });

    expect(await auth.signInWithPasskey()).toEqual({
      ok: false,
      reason: 'unsupported',
      code: undefined,
      message: 'Passkeys are not available in this browser.',
    });
    expect(auth.getState().error).toBeNull();
  });

  it('models the same NotSupportedError under conditional mediation', async () => {
    const webAuthn = {
      create: vi.fn(),
      get: vi.fn(() =>
        Promise.reject(
          new DOMException(
            "Resident credentials or empty 'allowCredentials' lists are not supported at this time.",
            'NotSupportedError'
          )
        )
      ),
    };
    const fetchMock = routedFetch({
      '/api/auth/login/passkey/options': () =>
        jsonResponse({
          challenge_id: 'ch_1',
          publicKey: { challenge: 'Y2hhbA', allowCredentials: [] },
        }),
    });
    const auth = authWith(fetchMock, { webAuthn });

    expect(
      await auth.signInWithPasskey({ mediation: 'conditional' })
    ).toMatchObject({ ok: false, reason: 'unsupported' });
    expect(auth.getState().error).toBeNull();
  });

  it('steps up with a passkey against the current session', async () => {
    const webAuthn = {
      create: vi.fn(),
      get: vi.fn(() => Promise.resolve({ id: 'cred_1', type: 'public-key' })),
    };
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        jsonResponse({ access_token: A1, expires_in: 600 }),
      '/api/auth/step-up/passkey/options': () =>
        jsonResponse({
          challenge_id: 'ch_1',
          publicKey: { challenge: 'Y2hhbA', userVerification: 'required' },
        }),
      '/api/auth/step-up': () =>
        jsonResponse({ access_token: A2, expires_in: 900 }),
    });
    const auth = authWith(fetchMock, { webAuthn });

    await auth.login({ email: 'a@b.test', password: 'pw' });
    const outcome = await auth.stepUpWithPasskey();

    expect(outcome).toEqual({ ok: true, expiresIn: 900 });
    expect(auth.getAccessToken()).toBe(A2);
    expect(auth.getState().status).toBe('authenticated');
  });

  it('reports an MFA challenge from a passkey with no user verification', async () => {
    const webAuthn = {
      create: vi.fn(),
      get: vi.fn(() => Promise.resolve({ id: 'cred_1', type: 'public-key' })),
    };
    const fetchMock = routedFetch({
      '/api/auth/login/passkey/options': () =>
        jsonResponse({
          challenge_id: 'ch_1',
          publicKey: { challenge: 'Y2hhbA' },
        }),
      '/api/auth/login/passkey/verify': () =>
        jsonResponse({
          mfa_required: true,
          mfa_ticket: 'tkt',
          factors: ['totp'],
        }),
    });
    const auth = authWith(fetchMock, { webAuthn });

    const outcome = await auth.signInWithPasskey();

    expect(outcome).toEqual({
      ok: true,
      kind: 'mfa-required',
      ticket: 'tkt',
      factors: ['totp'],
    });
    expect(auth.getAccessToken()).toBeNull();
  });
});

describe('AuthClient subscriptions', () => {
  it('hands out a new state object per transition', async () => {
    const fetchMock = routedFetch({
      '/api/auth/refresh': () =>
        jsonResponse({ access_token: A1, expires_in: 600 }),
    });
    const auth = authWith(fetchMock);
    const before = auth.getState();

    await auth.initialize();

    expect(auth.getState()).not.toBe(before);
  });

  it('stops notifying after unsubscribe', async () => {
    const fetchMock = routedFetch({
      '/api/auth/refresh': () =>
        jsonResponse({ access_token: A1, expires_in: 600 }),
    });
    const auth = authWith(fetchMock);
    const listener = vi.fn();
    auth.subscribe(listener)();

    await auth.initialize();
    expect(listener).not.toHaveBeenCalled();
  });

  it('drops every subscriber on dispose', async () => {
    const fetchMock = routedFetch({
      '/api/auth/refresh': () =>
        jsonResponse({ access_token: A1, expires_in: 600 }),
    });
    const auth = authWith(fetchMock);
    const listener = vi.fn();
    auth.subscribe(listener);

    auth.dispose();
    await auth.initialize();

    expect(listener).not.toHaveBeenCalled();
  });
});

/**
 * A fetch stub whose refresh route is held open by a deferred, so a domain
 * request can be issued while the startup refresh is still in flight. That
 * window is the race: the token field is null throughout it.
 */
function bootRace(options: { refreshCalls?: () => Response | Error } = {}): {
  fetchMock: Mock;
  releaseRefresh: (response: Response | Error) => void;
  refreshCallCount: () => number;
} {
  const gate = deferred<Response | Error>();
  let refreshCalls = 0;
  const fetchMock = vi.fn((url: string | URL, init: RequestInit = {}) => {
    const href = String(url);
    if (href.includes('/api/auth/refresh')) {
      refreshCalls += 1;
      const immediate = options.refreshCalls?.();
      if (immediate !== undefined) {
        return immediate instanceof Error
          ? Promise.reject(immediate)
          : Promise.resolve(immediate);
      }
      return gate.promise.then((result) =>
        result instanceof Error ? Promise.reject(result) : result
      );
    }
    void init;
    return Promise.resolve(jsonResponse({ ok: true }));
  });
  return {
    fetchMock,
    releaseRefresh: (response) => {
      gate.resolve(response);
    },
    refreshCallCount: () => refreshCalls,
  };
}

/** A domain client sharing one auth client, the way a consumer wires it. */
function domainClientFor(
  auth: AuthClient<User>,
  fetchMock: Mock
): ReturnType<typeof createApiClient> {
  return createApiClient({
    baseUrl: 'https://api.example.test',
    fetch: fetchMock,
    retries: 0,
    auth,
  });
}

describe('AuthClient boot race', () => {
  it('makes a domain request during boot wait and carry the token', async () => {
    const { fetchMock, releaseRefresh } = bootRace();
    const auth = authWith(fetchMock);
    const domain = domainClientFor(auth, fetchMock);

    const booting = auth.initialize();
    const domainCall = domain.get('/api/cars');
    await Promise.resolve();

    expect(callsTo(fetchMock, '/api/cars')).toHaveLength(0);

    releaseRefresh(jsonResponse({ access_token: A1, expires_in: 600 }));
    await booting;
    await domainCall;

    expect(bearerFor(fetchMock, '/api/cars')).toBe(`Bearer ${A1}`);
    expect(callsTo(fetchMock, '/api/cars')).toHaveLength(1);
  });

  it('resolves to anonymous without waiting when no refresh is running', async () => {
    const { fetchMock, refreshCallCount } = bootRace();
    const auth = authWith(fetchMock);
    const domain = domainClientFor(auth, fetchMock);

    await domain.get('/api/public/posts');

    expect(bearerFor(fetchMock, '/api/public/posts')).toBeNull();
    expect(refreshCallCount()).toBe(0);
  });

  it('resolves to anonymous once a cookieless boot refresh settles', async () => {
    const { fetchMock, releaseRefresh, refreshCallCount } = bootRace();
    const auth = authWith(fetchMock);
    const domain = domainClientFor(auth, fetchMock);

    const booting = auth.initialize();
    const domainCall = domain.get('/api/cars', { skipAuthRetry: true });
    await Promise.resolve();

    releaseRefresh(envelope(401, 'unauthorized'));
    await booting;
    await domainCall;

    expect(bearerFor(fetchMock, '/api/cars')).toBeNull();
    expect(auth.getState().status).toBe('anonymous');
    expect(refreshCallCount()).toBe(1);
  });

  it('shares one refresh across concurrent boot requests', async () => {
    const { fetchMock, releaseRefresh, refreshCallCount } = bootRace();
    const auth = authWith(fetchMock);
    const domain = domainClientFor(auth, fetchMock);

    const booting = auth.initialize();
    const calls = [
      domain.get('/api/cars'),
      domain.get('/api/parts'),
      domain.get('/api/builds'),
    ];
    await Promise.resolve();

    releaseRefresh(jsonResponse({ access_token: A1, expires_in: 600 }));
    await booting;
    await Promise.all(calls);

    expect(refreshCallCount()).toBe(1);
    expect(bearerFor(fetchMock, '/api/cars')).toBe(`Bearer ${A1}`);
    expect(bearerFor(fetchMock, '/api/parts')).toBe(`Bearer ${A1}`);
    expect(bearerFor(fetchMock, '/api/builds')).toBe(`Bearer ${A1}`);
  });

  it('does not hang a caller when the boot refresh fails outright', async () => {
    const { fetchMock, releaseRefresh } = bootRace();
    const auth = authWith(fetchMock);
    const domain = domainClientFor(auth, fetchMock);

    const booting = auth.initialize();
    const domainCall = domain.get('/api/cars', { skipAuthRetry: true });
    await Promise.resolve();

    releaseRefresh(new Error('the network dropped'));
    await booting;
    await expect(domainCall).resolves.toMatchObject({ status: 200 });

    expect(bearerFor(fetchMock, '/api/cars')).toBeNull();
  });

  it('waits on a mid session refresh the same way', async () => {
    const { fetchMock, releaseRefresh } = bootRace();
    const auth = authWith(fetchMock);
    const domain = domainClientFor(auth, fetchMock);

    const refreshing = auth.refresh();
    const domainCall = domain.get('/api/cars');
    await Promise.resolve();

    releaseRefresh(jsonResponse({ access_token: A2, expires_in: 600 }));
    await refreshing;
    await domainCall;

    expect(bearerFor(fetchMock, '/api/cars')).toBe(`Bearer ${A2}`);
  });
});

describe('AuthClient offline refresh', () => {
  afterEach(() => {
    reportNetworkSuccess();
  });

  /** A signed in client whose refresh fails at the network layer first. */
  async function signedInWithOfflineRefresh(
    afterOutage: (call: number) => Response | Error,
    options: Partial<AuthClientOptions<User>> = {}
  ): Promise<{ auth: AuthClient<User>; fetchMock: Mock }> {
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        jsonResponse({ access_token: A1, expires_in: 600 }),
      '/api/auth/refresh': (call) =>
        call === 0 ? new TypeError('Failed to fetch') : afterOutage(call),
    });
    const auth = authWith(fetchMock, {
      loadUser: () => Promise.resolve(ALICE),
      ...options,
    });
    await auth.login({ email: 'a@b.test', password: 'pw' });
    return { auth, fetchMock };
  }

  it('keeps the session through a refresh that failed offline', async () => {
    const onSessionEnded = vi.fn();
    const { auth } = await signedInWithOfflineRefresh(
      () => jsonResponse({ access_token: A2, expires_in: 600 }),
      { onSessionEnded }
    );

    await expect(auth.refresh()).resolves.toBeNull();

    expect(onSessionEnded).not.toHaveBeenCalled();
    expect(auth.getState()).toMatchObject({
      status: 'authenticated',
      user: ALICE,
      hasAccessToken: true,
      sessionEnded: null,
    });
    expect(auth.getState().error).toBeInstanceOf(ApiNetworkError);
    expect(auth.getAccessToken()).toBe(A1);
  });

  it('refreshes once the connection returns', async () => {
    const { auth, fetchMock } = await signedInWithOfflineRefresh(() =>
      jsonResponse({ access_token: A2, expires_in: 600 })
    );

    await auth.refresh();
    expect(callsTo(fetchMock, '/api/auth/refresh')).toHaveLength(1);

    reportNetworkSuccess();

    await vi.waitFor(() => {
      expect(auth.getAccessToken()).toBe(A2);
    });
    expect(callsTo(fetchMock, '/api/auth/refresh')).toHaveLength(2);
    expect(auth.getState()).toMatchObject({
      status: 'authenticated',
      hasAccessToken: true,
      error: null,
    });
  });

  it('ends the session when the retry is refused', async () => {
    const onSessionEnded = vi.fn();
    const { auth } = await signedInWithOfflineRefresh(
      () => envelope(401, 'SESSION_REVOKED'),
      { onSessionEnded }
    );

    await auth.refresh();
    reportNetworkSuccess();

    await vi.waitFor(() => {
      expect(auth.getState().status).toBe('anonymous');
    });
    expect(auth.getAccessToken()).toBeNull();
    expect(onSessionEnded).toHaveBeenCalledTimes(1);
  });

  it('drops the held token at its expiry while offline', async () => {
    const scheduled: { handler: () => void; ms: number }[] = [];
    const { auth } = await signedInWithOfflineRefresh(
      () => jsonResponse({ access_token: A2, expires_in: 600 }),
      {
        setTimeoutImpl: (handler, ms) => {
          scheduled.push({ handler, ms });
          return inertHandle();
        },
        clearTimeoutImpl: () => undefined,
      }
    );

    await auth.refresh();
    const expiry = scheduled.find(({ ms }) => ms > 30_000);
    expect(expiry?.ms).toBeGreaterThan(590_000);
    expect(expiry?.ms).toBeLessThanOrEqual(600_000);

    expiry?.handler();

    expect(auth.getAccessToken()).toBeNull();
    expect(auth.getState()).toMatchObject({
      status: 'authenticated',
      user: ALICE,
      hasAccessToken: false,
    });
  });

  it('stops waiting once disposed', async () => {
    const { auth, fetchMock } = await signedInWithOfflineRefresh(() =>
      jsonResponse({ access_token: A2, expires_in: 600 })
    );

    await auth.refresh();
    auth.dispose();
    reportNetworkSuccess();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(callsTo(fetchMock, '/api/auth/refresh')).toHaveLength(1);
  });

  it('runs the startup refresh again once the connection returns', async () => {
    const fetchMock = routedFetch({
      '/api/auth/refresh': (call) =>
        call === 0
          ? new TypeError('Failed to fetch')
          : jsonResponse({ access_token: A1, expires_in: 600 }),
    });
    const auth = authWith(fetchMock, {
      loadUser: () => Promise.resolve(ALICE),
    });

    await expect(auth.initialize()).resolves.toBeNull();
    expect(auth.getState().status).toBe('anonymous');

    reportNetworkSuccess();

    await vi.waitFor(() => {
      expect(auth.getState().status).toBe('authenticated');
    });
    expect(auth.getAccessToken()).toBe(A1);
  });

  it('does not rerun the startup refresh after a sign in', async () => {
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        jsonResponse({ access_token: A1, expires_in: 600 }),
      '/api/auth/refresh': () => new TypeError('Failed to fetch'),
    });
    const auth = authWith(fetchMock, {
      loadUser: () => Promise.resolve(ALICE),
    });

    await auth.initialize();
    await auth.login({ email: 'a@b.test', password: 'pw' });
    reportNetworkSuccess();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(callsTo(fetchMock, '/api/auth/refresh')).toHaveLength(1);
  });

  it('leaves a pending MFA challenge alone on reconnect', async () => {
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        jsonResponse({
          mfa_required: true,
          mfa_ticket: 't1',
          factors: ['totp'],
        }),
      '/api/auth/refresh': () => new TypeError('Failed to fetch'),
    });
    const auth = authWith(fetchMock);

    await auth.initialize();
    await auth.login({ email: 'a@b.test', password: 'pw' });
    reportNetworkSuccess();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(callsTo(fetchMock, '/api/auth/refresh')).toHaveLength(1);
    expect(auth.getState().pendingMfa).toMatchObject({ ticket: 't1' });
  });

  describe('backoff', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      configureReachability({ probe: false });
    });

    afterEach(() => {
      reportNetworkSuccess();
      configureReachability();
      vi.useRealTimers();
    });

    it('retries a refresh that failed offline with backoff on its own', async () => {
      const { auth, fetchMock } = await signedInWithOfflineRefresh((call) =>
        call < 3
          ? new TypeError('Failed to fetch')
          : jsonResponse({ access_token: A2, expires_in: 600 })
      );

      await auth.refresh();
      expect(callsTo(fetchMock, '/api/auth/refresh')).toHaveLength(1);

      await vi.advanceTimersByTimeAsync(999);
      expect(callsTo(fetchMock, '/api/auth/refresh')).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(callsTo(fetchMock, '/api/auth/refresh')).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(1_999);
      expect(callsTo(fetchMock, '/api/auth/refresh')).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(callsTo(fetchMock, '/api/auth/refresh')).toHaveLength(3);
      await vi.advanceTimersByTimeAsync(4_000);
      expect(callsTo(fetchMock, '/api/auth/refresh')).toHaveLength(4);

      await vi.waitFor(() => {
        expect(auth.getAccessToken()).toBe(A2);
      });
      expect(auth.getState()).toMatchObject({
        status: 'authenticated',
        hasAccessToken: true,
        error: null,
      });

      await vi.advanceTimersByTimeAsync(120_000);
      expect(callsTo(fetchMock, '/api/auth/refresh')).toHaveLength(4);
    });

    it('caps the wait at refreshRetryMaxMs', async () => {
      const { auth, fetchMock } = await signedInWithOfflineRefresh(
        () => new TypeError('Failed to fetch'),
        { refreshRetryBaseMs: 100, refreshRetryMaxMs: 250 }
      );

      await auth.refresh();
      await vi.advanceTimersByTimeAsync(100);
      expect(callsTo(fetchMock, '/api/auth/refresh')).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(200);
      expect(callsTo(fetchMock, '/api/auth/refresh')).toHaveLength(3);
      await vi.advanceTimersByTimeAsync(250);
      expect(callsTo(fetchMock, '/api/auth/refresh')).toHaveLength(4);
      await vi.advanceTimersByTimeAsync(250);
      expect(callsTo(fetchMock, '/api/auth/refresh')).toHaveLength(5);

      auth.dispose();
    });

    it('stops retrying once a retry is refused', async () => {
      const { auth, fetchMock } = await signedInWithOfflineRefresh(() =>
        envelope(401, 'SESSION_REVOKED')
      );

      await auth.refresh();
      await vi.advanceTimersByTimeAsync(1_000);
      await vi.waitFor(() => {
        expect(auth.getState().status).toBe('anonymous');
      });

      await vi.advanceTimersByTimeAsync(120_000);
      expect(callsTo(fetchMock, '/api/auth/refresh')).toHaveLength(2);
    });

    it('stops retrying on sign-out', async () => {
      const fetchMock = routedFetch({
        '/api/auth/login': () =>
          jsonResponse({ access_token: A1, expires_in: 600 }),
        '/api/auth/logout': () => new Response(null, { status: 204 }),
        '/api/auth/refresh': () => new TypeError('Failed to fetch'),
      });
      const auth = authWith(fetchMock, {
        loadUser: () => Promise.resolve(ALICE),
      });
      await auth.login({ email: 'a@b.test', password: 'pw' });

      await auth.refresh();
      await auth.logout();
      await vi.advanceTimersByTimeAsync(120_000);

      expect(callsTo(fetchMock, '/api/auth/refresh')).toHaveLength(1);
    });

    it('retries at once when the network answers again', async () => {
      const { auth, fetchMock } = await signedInWithOfflineRefresh(() =>
        jsonResponse({ access_token: A2, expires_in: 600 })
      );

      await auth.refresh();
      reportNetworkSuccess();
      await vi.advanceTimersByTimeAsync(0);

      await vi.waitFor(() => {
        expect(auth.getAccessToken()).toBe(A2);
      });
      expect(callsTo(fetchMock, '/api/auth/refresh')).toHaveLength(2);
    });

    it('retries the startup refresh with backoff', async () => {
      const fetchMock = routedFetch({
        '/api/auth/refresh': (call) =>
          call < 2
            ? new TypeError('Failed to fetch')
            : jsonResponse({ access_token: A1, expires_in: 600 }),
      });
      const auth = authWith(fetchMock, {
        loadUser: () => Promise.resolve(ALICE),
      });

      await auth.initialize();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(callsTo(fetchMock, '/api/auth/refresh')).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(1_999);
      expect(callsTo(fetchMock, '/api/auth/refresh')).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(1);

      expect(callsTo(fetchMock, '/api/auth/refresh')).toHaveLength(3);
      await vi.waitFor(() => {
        expect(auth.getState().status).toBe('authenticated');
      });
    });
  });

  it('still ends the session on a refused startup refresh', async () => {
    const fetchMock = routedFetch({
      '/api/auth/refresh': () => envelope(401, 'INVALID_TOKEN'),
    });
    const auth = authWith(fetchMock);

    await auth.initialize();
    reportNetworkSuccess();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(callsTo(fetchMock, '/api/auth/refresh')).toHaveLength(1);
  });
});
