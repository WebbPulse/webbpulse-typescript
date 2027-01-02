import {
  AccountChangedError,
  ApiError,
  createApiClient,
  type ApiClientOptions,
} from '@webbpulse/api-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createAuthClient,
  type AuthClient,
  type AuthClientOptions,
} from './auth-client.js';
import { AuthSessionEndedError } from './errors.js';
import { stubAuthenticator } from './testing-fetch.js';

const BASE_URL = 'https://api.example.test';

/** One request the stubbed server received. */
interface Sent {
  path: string;
  authorization: string | null;
}

/** Answers one request, given how many its path had before it. */
type Route = (call: number) => Response | Promise<Response>;

/** A promise settled by hand. */
interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
}

/** A `BroadcastChannel` that delivers at once to its open peers. */
class FakeChannel {
  static open: FakeChannel[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;

  constructor(readonly name: string) {
    FakeChannel.open.push(this);
  }

  /** Delivers to every other open channel of this name. */
  postMessage(data: unknown): void {
    for (const peer of [...FakeChannel.open]) {
      if (peer !== this && peer.name === this.name) {
        peer.onmessage?.({ data });
      }
    }
  }

  /** Leaves the channel. */
  close(): void {
    FakeChannel.open = FakeChannel.open.filter((peer) => peer !== this);
  }
}

/** Makes a promise and the function that settles it. */
function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

/** An unsigned JWT carrying `claims`. */
function unsigned(claims: Record<string, unknown>): string {
  const encode = (value: unknown): string =>
    btoa(JSON.stringify(value)).replace(/=+$/, '');
  return `${encode({ alg: 'none' })}.${encode(claims)}.x`;
}

/** An unsigned JWT for an account, distinct for each `serial`. */
function tokenFor(accountId: string, serial = 0): string {
  return unsigned({ sub: accountId, serial });
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** A token response for an account. */
function session(accountId: string, serial = 0): Response {
  return json({
    access_token: tokenFor(accountId, serial),
    expires_in: 900,
    user: { id: accountId },
  });
}

/** A server answering by path, and the requests it received. */
function server(routes: Record<string, Route>): {
  fetch: typeof globalThis.fetch;
  sent: Sent[];
  to: (path: string) => Sent[];
} {
  const sent: Sent[] = [];
  const to = (path: string): Sent[] =>
    sent.filter((request) => request.path === path);
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : input;
    const path = new URL(url).pathname;
    const route = routes[path];
    if (route === undefined) {
      throw new Error(`No route stubbed for ${path}`);
    }
    const call = to(path).length;
    sent.push({
      path,
      authorization: new Headers(init?.headers).get('authorization'),
    });
    return route(call);
  };
  return { fetch, sent, to };
}

const clients: AuthClient[] = [];

/** An auth client over a stubbed server, disposed after the test. */
function authOver(
  fetch: typeof globalThis.fetch,
  options: Partial<AuthClientOptions<unknown>> = {}
): AuthClient {
  const client = createAuthClient({
    baseUrl: BASE_URL,
    disableProactiveRefresh: true,
    clientOptions: { fetch, retries: 0 },
    ...options,
  });
  clients.push(client);
  return client;
}

const REFRESH = '/api/auth/refresh';
const LOGIN = '/api/auth/login';
const LOGOUT = '/api/auth/logout';
const NOTES = '/notes';
const STEP_UP = '/api/auth/step-up';
const STEP_UP_PASSKEY = '/api/auth/step-up/passkey/options';
const CREDENTIALS = { email: 'ben@example.test', password: 'pw' };

beforeEach(() => {
  FakeChannel.open = [];
  vi.stubGlobal('BroadcastChannel', FakeChannel);
});

afterEach(() => {
  for (const client of clients.splice(0)) {
    client.dispose();
  }
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('AuthClient account', () => {
  it('ties itself to the first account and accepts its renewals', async () => {
    const onSessionEnded = vi.fn();
    const { fetch } = server({ [REFRESH]: (call) => session('ann', call) });
    const auth = authOver(fetch, { onSessionEnded });
    expect(auth.getAccountId()).toBeNull();

    await auth.initialize();
    expect(auth.getAccountId()).toBe('ann');

    await expect(auth.refresh()).resolves.toBe(tokenFor('ann', 1));
    expect(auth.getState().status).toBe('authenticated');
    expect(onSessionEnded).not.toHaveBeenCalled();
  });

  it.each([
    ['a different account', () => session('ben')],
    ['an unreadable token', () => json({ access_token: 'opaque' })],
  ])('ends the session when a refresh answers with %s', async (_, answer) => {
    const onSessionEnded = vi.fn<(error: AuthSessionEndedError) => void>();
    const receive = vi.fn();
    const { fetch, to } = server({
      [REFRESH]: (call) => (call === 0 ? session('ann') : answer()),
    });
    const auth = authOver(fetch, { onSessionEnded, bootData: { receive } });
    await auth.initialize();
    receive.mockClear();

    await expect(auth.refresh()).resolves.toBeNull();

    expect(auth.getAccessToken()).toBeNull();
    expect(auth.getAccountId()).toBeNull();
    expect(auth.getState()).toMatchObject({
      status: 'anonymous',
      user: null,
      hasAccessToken: false,
      error: null,
      sessionEnded: { reason: 'account-changed' },
    });
    expect(receive).not.toHaveBeenCalled();
    expect(onSessionEnded).toHaveBeenCalledTimes(1);
    expect(to(LOGOUT)).toHaveLength(0);
  });

  it('refuses a different account on the proactive refresh', async () => {
    vi.useFakeTimers();
    const onSessionEnded = vi.fn();
    const { fetch } = server({
      [REFRESH]: (call) => session(call === 0 ? 'ann' : 'ben'),
    });
    const auth = authOver(fetch, {
      onSessionEnded,
      disableProactiveRefresh: false,
    });
    await auth.initialize();

    await vi.advanceTimersByTimeAsync(900_000);

    expect(auth.getAccessToken()).toBeNull();
    expect(onSessionEnded).toHaveBeenCalledTimes(1);
  });

  it('sends no further refresh, and no sign-out, once the account changed', async () => {
    const { fetch, to } = server({
      [REFRESH]: (call) => session(call === 0 ? 'ann' : 'ben'),
      [LOGOUT]: () => json({}),
    });
    const auth = authOver(fetch);
    await auth.initialize();
    await auth.refresh();

    await expect(auth.refresh()).resolves.toBeNull();
    await expect(auth.initialize()).resolves.toBeNull();
    await auth.logout();

    expect(to(REFRESH)).toHaveLength(2);
    expect(to(LOGOUT)).toHaveLength(0);
    expect(auth.getAccessToken()).toBeNull();
  });

  it('notifies once when two refreshes both find a different account', async () => {
    const onSessionEnded = vi.fn();
    const { fetch } = server({
      [REFRESH]: (call) => session(call === 0 ? 'ann' : 'ben', call),
    });
    const auth = authOver(fetch, { onSessionEnded });
    await auth.initialize();

    const answers = await Promise.all([
      auth.refresh(),
      auth.refresh(),
      auth.initialize(),
      auth.waitForToken(),
    ]);

    expect(answers).toEqual([null, null, null, null]);
    expect(onSessionEnded).toHaveBeenCalledTimes(1);
  });

  it('ends an expired session as usual and keeps the account', async () => {
    const { fetch } = server({
      [REFRESH]: (call) =>
        call === 0
          ? session('ann')
          : call === 1
            ? json({}, 401)
            : session('ben'),
    });
    const auth = authOver(fetch);
    await auth.initialize();

    await expect(auth.refresh()).resolves.toBeNull();
    expect(auth.getState().sessionEnded?.reason).toBe('refresh-failed');
    expect(auth.getAccountId()).toBe('ann');

    await expect(auth.refresh()).resolves.toBeNull();
    expect(auth.getState().sessionEnded?.reason).toBe('account-changed');
  });

  it('follows a deliberate sign-in to another account', async () => {
    const onSessionEnded = vi.fn();
    const { fetch } = server({
      [REFRESH]: (call) => session(call === 0 ? 'ann' : 'ben', call),
      [LOGIN]: () => session('ben'),
    });
    const auth = authOver(fetch, { onSessionEnded });
    await auth.initialize();

    await auth.login({ email: 'ben@example.test', password: 'x' });
    expect(auth.getAccountId()).toBe('ben');
    await expect(auth.refresh()).resolves.toBe(tokenFor('ben', 1));
    expect(onSessionEnded).not.toHaveBeenCalled();
  });

  it('accepts a sign-in after the account changed', async () => {
    const { fetch } = server({
      [REFRESH]: (call) => session(call === 0 ? 'ann' : 'ben', call),
      [LOGIN]: () => session('ben'),
    });
    const auth = authOver(fetch);
    await auth.initialize();
    await auth.refresh();

    await auth.login({ email: 'ben@example.test', password: 'x' });

    expect(auth.getState()).toMatchObject({
      status: 'authenticated',
      sessionEnded: null,
    });
    await expect(auth.refresh()).resolves.toBe(tokenFor('ben', 2));
  });

  it('forgets the account on a sign-out', async () => {
    const { fetch } = server({
      [REFRESH]: () => session('ann'),
      [LOGIN]: () => session('ben'),
      [LOGOUT]: () => json({}),
    });
    const auth = authOver(fetch);
    await auth.initialize();
    await auth.logout();
    expect(auth.getAccountId()).toBeNull();

    await auth.login(CREDENTIALS);
    expect(auth.getAccountId()).toBe('ben');
  });

  it('drops a refresh that a sign-in overtook', async () => {
    const late = deferred<Response>();
    const onSessionEnded = vi.fn();
    const { fetch } = server({
      [REFRESH]: (call) => (call === 0 ? session('ann') : late.promise),
      [LOGIN]: () => session('ben'),
    });
    const auth = authOver(fetch, { onSessionEnded });
    await auth.initialize();

    const refreshing = auth.refresh();
    const waiting = auth.waitForToken();
    await auth.login({ email: 'ben@example.test', password: 'x' });
    late.resolve(session('ann', 1));

    await expect(refreshing).resolves.toBeNull();
    await expect(waiting).resolves.toBeNull();
    expect(auth.getAccessToken()).toBe(tokenFor('ben'));
    expect(onSessionEnded).not.toHaveBeenCalled();
  });

  it('keeps the ended state when a profile load answers late', async () => {
    const profile = deferred<unknown>();
    const { fetch } = server({
      [REFRESH]: (call) => session(call === 0 ? 'ann' : 'ben'),
    });
    const loadUser = vi
      .fn<() => Promise<unknown>>()
      .mockResolvedValueOnce({ id: 'ann' })
      .mockReturnValueOnce(profile.promise);
    const auth = authOver(fetch, { loadUser });
    await auth.initialize();

    const reloading = auth.reloadUser();
    await auth.refresh();
    profile.resolve({ id: 'ann' });
    await reloading;

    expect(auth.getState()).toMatchObject({ status: 'anonymous', user: null });
  });

  describe.each([
    ['is opaque', 'opaque'],
    ['has no sub', unsigned({ aud: 'api' })],
    ['has an empty sub', unsigned({ sub: '' })],
    ['has a numeric sub', unsigned({ sub: 7 })],
    ['has claims that do not parse', 'e30.!!!.x'],
  ])('once the account is known, refuses a token that %s', (_, token) => {
    /** A client that knows its account, whose later refreshes `next` answers. */
    async function known(
      next: Route,
      options: Partial<AuthClientOptions<unknown>> = {}
    ): Promise<AuthClient> {
      const { fetch } = server({
        [REFRESH]: (call) => (call === 0 ? session('ann') : next(call)),
      });
      const auth = authOver(fetch, options);
      await auth.initialize();
      return auth;
    }

    /** Asserts that the next refresh ends the session without the token. */
    async function expectRefused(auth: AuthClient): Promise<void> {
      await expect(auth.refresh()).resolves.toBeNull();
      expect(auth.getAccessToken()).toBeNull();
      expect(auth.getState().sessionEnded?.reason).toBe('account-changed');
    }

    it('after a renewal', async () => {
      const auth = await known((call) =>
        call === 1 ? session('ann', 1) : json({ access_token: token })
      );
      await auth.refresh();
      await expectRefused(auth);
    });

    it('after the held token was dropped at its expiry', async () => {
      const timers: { handler: () => void; ms: number }[] = [];
      const auth = await known(
        (call) => {
          if (call === 1) {
            throw new TypeError('Failed to fetch');
          }
          return json({ access_token: token });
        },
        {
          setTimeoutImpl: (handler, ms) => {
            timers.push({ handler, ms });
            const handle = setTimeout(() => undefined, 0);
            clearTimeout(handle);
            return handle;
          },
          clearTimeoutImpl: () => undefined,
        }
      );
      await auth.refresh();
      timers.find(({ ms }) => ms > 30_000)?.handler();
      expect(auth.getAccessToken()).toBeNull();
      expect(auth.getAccountId()).toBe('ann');
      await expectRefused(auth);
    });

    it.each([
      ['refresh', (auth: AuthClient) => auth.refresh()],
      ['a second startup', (auth: AuthClient) => auth.initialize()],
    ])('after the session expired, on %s', async (_name, again) => {
      const auth = await known((call) =>
        call === 1 ? json({}, 401) : json({ access_token: token })
      );
      await auth.refresh();
      expect(auth.getState().sessionEnded?.reason).toBe('refresh-failed');
      await expect(again(auth)).resolves.toBeNull();
      expect(auth.getAccessToken()).toBeNull();
      expect(auth.getState().sessionEnded?.reason).toBe('account-changed');
    });
  });
});

/** Tokens that name no account. */
const UNNAMED: [string, string][] = [
  ['an opaque token', 'opaque'],
  ['no sub', unsigned({ jti: 'x' })],
  ['an empty sub', unsigned({ sub: '' })],
  ['a numeric sub', unsigned({ sub: 7 })],
  ['unparsable claims', 'a.%%%.c'],
];

describe('a token that names no account, with none known', () => {
  it.each(UNNAMED)('is refused on a page load: %s', async (_name, token) => {
    const onSessionEnded = vi.fn();
    const { fetch, sent } = server({
      [REFRESH]: () => json({ access_token: token, expires_in: 900 }),
    });
    const auth = authOver(fetch, { onSessionEnded });

    await expect(auth.initialize()).resolves.toBeNull();

    const state = auth.getState();
    expect(state).toMatchObject({
      status: 'anonymous',
      hasAccessToken: false,
      error: { reason: 'account-unknown' },
      sessionEnded: null,
    });
    expect(state.error?.message).not.toContain(token);
    expect(auth.getAccessToken()).toBeNull();
    expect(onSessionEnded).not.toHaveBeenCalled();
    expect(sent.map((request) => request.path)).toEqual([REFRESH]);
  });

  it('is not asked for again on a timer', async () => {
    vi.useFakeTimers();
    const { fetch, sent } = server({
      [REFRESH]: () => json({ access_token: 'opaque', expires_in: 900 }),
    });
    const auth = authOver(fetch, { disableProactiveRefresh: false });
    await auth.initialize();
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(sent).toHaveLength(1);
  });

  it.each<[string, string, (auth: AuthClient) => Promise<unknown>]>([
    ['a password', LOGIN, (auth) => auth.login(CREDENTIALS)],
    [
      'a second factor',
      '/api/auth/login/totp',
      (auth) => auth.completeTotp({ ticket: 't', code: '123456' }),
    ],
    ['a sign-up', '/api/auth/register', (auth) => auth.signUp(CREDENTIALS)],
    [
      'a handoff',
      '/api/auth/desktop-handoff/exchange',
      (auth) =>
        auth.exchangeDesktopHandoff({
          code: 'c',
          codeVerifier: 'v'.repeat(43),
          scheme: 'app',
        }),
    ],
  ])('is refused on a sign-in with %s', async (_name, path, signIn) => {
    const onSessionEnded = vi.fn();
    const { fetch, sent } = server({
      [path]: () => json({ access_token: 'opaque', expires_in: 900 }),
    });
    const auth = authOver(fetch, {
      onSessionEnded,
      desktopHandoffSchemes: ['app'],
    });

    await expect(signIn(auth)).rejects.toMatchObject({
      reason: 'account-unknown',
    });

    expect(auth.getAccessToken()).toBeNull();
    expect(auth.getState()).toMatchObject({
      status: 'anonymous',
      error: { reason: 'account-unknown' },
    });
    expect(onSessionEnded).not.toHaveBeenCalled();
    expect(sent.map((request) => request.path)).toEqual([path]);
  });

  it('is refused on a passkey sign-in', async () => {
    const { fetch } = server({
      '/api/auth/login/passkey/options': () =>
        json({ challenge_id: 'ch', publicKey: { challenge: 'AA' } }),
      '/api/auth/login/passkey/verify': () => json({ access_token: 'opaque' }),
    });
    const auth = authOver(fetch, { webAuthn: stubAuthenticator() });
    await expect(auth.signInWithPasskey()).rejects.toMatchObject({
      reason: 'account-unknown',
    });
    expect(auth.getState().status).toBe('anonymous');
  });

  it('ends the earlier session when a sign-in is refused', async () => {
    const onSessionEnded = vi.fn();
    const { fetch, to } = server({
      [REFRESH]: () => session('ann'),
      [LOGIN]: () => json({ access_token: 'opaque' }),
    });
    const auth = authOver(fetch, { onSessionEnded });
    await auth.initialize();

    await expect(auth.login(CREDENTIALS)).rejects.toMatchObject({
      reason: 'account-unknown',
    });

    expect(auth.getAccessToken()).toBeNull();
    expect(auth.getAccountId()).toBeNull();
    expect(auth.getState()).toMatchObject({
      status: 'anonymous',
      user: null,
      sessionEnded: { reason: 'account-unknown' },
    });
    expect(onSessionEnded).toHaveBeenCalledTimes(1);
    expect(to(LOGOUT)).toHaveLength(0);
  });
});

describe('a step-up answered after its session was replaced', () => {
  /** A step-up as the first account, held open until `answer` resolves. */
  async function held(passkey: boolean): Promise<{
    auth: AuthClient;
    answer: Deferred<Response>;
    outcome: Promise<unknown>;
    onSessionEnded: ReturnType<typeof vi.fn>;
  }> {
    const answer = deferred<Response>();
    const onSessionEnded = vi.fn();
    const { fetch, to } = server({
      [REFRESH]: () => session('ann'),
      [LOGIN]: () => session('ben'),
      [LOGOUT]: () => json({}),
      [STEP_UP]: () => answer.promise,
      [STEP_UP_PASSKEY]: () =>
        json({ challenge_id: 'ch', publicKey: { challenge: 'AA' } }),
    });
    const auth = authOver(fetch, {
      onSessionEnded,
      webAuthn: stubAuthenticator(),
    });
    await auth.initialize();
    const started: Promise<unknown> = passkey
      ? auth.stepUpWithPasskey()
      : auth.stepUp({ code: '123456' });
    const outcome = started.catch((error: unknown) => error);
    await vi.waitFor(() => {
      expect(to(STEP_UP)).toHaveLength(1);
    });
    onSessionEnded.mockClear();
    return { auth, answer, outcome, onSessionEnded };
  }

  /** The answers the held step-up can get. */
  const answers: [string, () => Response][] = [
    ['accepted', () => session('ann', 2)],
    ['refused', () => json({ detail: { code: 'mfa_invalid' } }, 400)],
  ];

  describe.each([
    ['a code', false],
    ['a passkey', true],
  ])('with %s', (_method, passkey) => {
    it.each(answers)('keeps a newer sign-in when %s', async (_name, reply) => {
      const { auth, answer, outcome, onSessionEnded } = await held(passkey);
      await auth.login(CREDENTIALS);
      const before = auth.getState();

      answer.resolve(reply());

      await expect(outcome).resolves.toBeInstanceOf(AuthSessionEndedError);
      expect(auth.getState()).toEqual(before);
      expect(auth.getAccountId()).toBe('ben');
      expect(auth.getAccessToken()).toBe(tokenFor('ben'));
      expect(onSessionEnded).not.toHaveBeenCalled();
    });

    it.each(answers)('stays signed out when %s', async (_name, reply) => {
      const { auth, answer, outcome } = await held(passkey);
      await auth.logout();

      answer.resolve(reply());

      await expect(outcome).resolves.toBeInstanceOf(AuthSessionEndedError);
      expect(auth.getState().status).toBe('anonymous');
      expect(auth.getAccessToken()).toBeNull();
    });

    it.each(answers)('stays ended when %s', async (_name, reply) => {
      const { auth, answer, outcome } = await held(passkey);
      const [channel] = FakeChannel.open;
      new FakeChannel(channel?.name ?? '').postMessage({
        type: 'account-changed',
        accountId: 'ann',
      });
      expect(auth.getState().status).toBe('anonymous');

      answer.resolve(reply());

      await expect(outcome).resolves.toMatchObject({
        reason: 'account-changed',
      });
      expect(auth.getState()).toMatchObject({
        status: 'anonymous',
        sessionEnded: { reason: 'account-changed' },
      });
      expect(auth.getAccessToken()).toBeNull();
    });
  });
});

describe('AuthClient account in other tabs', () => {
  it('ends the tabs tied to the earlier account and no others', async () => {
    const endedFirst = vi.fn();
    const endedPeer = vi.fn();
    const endedOther = vi.fn();
    const first = authOver(
      server({ [REFRESH]: (call) => session(call === 0 ? 'ann' : 'ben') })
        .fetch,
      { onSessionEnded: endedFirst }
    );
    const peerServer = server({ [REFRESH]: () => session('ann') });
    const peer = authOver(peerServer.fetch, { onSessionEnded: endedPeer });
    const other = authOver(server({ [REFRESH]: () => session('ben') }).fetch, {
      onSessionEnded: endedOther,
    });
    await Promise.all([
      first.initialize(),
      peer.initialize(),
      other.initialize(),
    ]);

    await first.refresh();

    expect(peer.getAccessToken()).toBeNull();
    expect(peer.getState().sessionEnded?.reason).toBe('account-changed');
    expect(endedFirst).toHaveBeenCalledTimes(1);
    expect(endedPeer).toHaveBeenCalledTimes(1);
    expect(peerServer.to(REFRESH)).toHaveLength(1);
    expect(other.getAccessToken()).toBe(tokenFor('ben'));
    expect(endedOther).not.toHaveBeenCalled();
  });

  it('tells them even when the first tab fails to handle the ending', async () => {
    const routes = server({
      [REFRESH]: (call) => session(call === 2 ? 'ben' : 'ann'),
    });
    const peer = authOver(routes.fetch);
    const first = authOver(routes.fetch, {
      onSessionEnded: () => {
        throw new Error('handler failed');
      },
    });
    await peer.initialize();
    await first.initialize();

    await first.refresh();

    expect(peer.getState().sessionEnded?.reason).toBe('account-changed');
  });

  it('ignores messages it does not recognise and closes on dispose', async () => {
    const auth = authOver(server({ [REFRESH]: () => session('ann') }).fetch);
    await auth.initialize();
    const stranger = new FakeChannel(`webbpulse-auth:${BASE_URL}`);
    for (const data of [null, 'ann', { type: 'other', accountId: 'ann' }]) {
      stranger.postMessage(data);
    }
    expect(auth.getAccountId()).toBe('ann');

    auth.dispose();
    expect(FakeChannel.open).toEqual([stranger]);
  });

  it.each([
    ['is missing', undefined],
    [
      'refuses to open',
      class {
        constructor() {
          throw new Error('denied');
        }
      },
    ],
  ])('still refuses a token when BroadcastChannel %s', async (_, channel) => {
    vi.stubGlobal('BroadcastChannel', channel);
    const auth = authOver(
      server({ [REFRESH]: (call) => session(call === 0 ? 'ann' : 'ben') }).fetch
    );
    await auth.initialize();
    await expect(auth.refresh()).resolves.toBeNull();
    expect(auth.getState().sessionEnded?.reason).toBe('account-changed');
  });
});

describe('requests made under the earlier account', () => {
  it('does not replay a write whose refresh finds another account', async () => {
    const { fetch, to } = server({
      [REFRESH]: (call) => session(call === 0 ? 'ann' : 'ben'),
      [NOTES]: () => json({}, 401),
    });
    const auth = authOver(fetch);
    const onUnauthorized = vi.fn();
    const api = createApiClient({
      baseUrl: BASE_URL,
      fetch,
      auth,
      onUnauthorized,
    });
    await auth.initialize();

    const writes = await Promise.allSettled([
      api.post(NOTES, { text: 'one' }),
      api.post(NOTES, { text: 'two' }),
    ]);

    for (const write of writes) {
      expect(write).toMatchObject({
        status: 'rejected',
        reason: { name: 'AccountChangedError' },
      });
    }
    expect(onUnauthorized).not.toHaveBeenCalled();
    expect(to(NOTES).map((request) => request.authorization)).toEqual([
      `Bearer ${tokenFor('ann')}`,
      `Bearer ${tokenFor('ann')}`,
    ]);
    expect(to(REFRESH)).toHaveLength(2);
  });

  it('does not send a write that was waiting on that refresh', async () => {
    const late = deferred<Response>();
    const { fetch, to } = server({
      [REFRESH]: (call) => (call === 0 ? session('ann') : late.promise),
      [NOTES]: () => json({}),
    });
    const auth = authOver(fetch);
    const api = createApiClient({ baseUrl: BASE_URL, fetch, auth });
    await auth.initialize();

    const refreshing = auth.refresh();
    const write = api.post(NOTES, { text: 'one' });
    late.resolve(session('ben'));

    await expect(write).rejects.toBeInstanceOf(AccountChangedError);
    await refreshing;
    expect(to(NOTES)).toHaveLength(0);
  });

  it.each<
    [
      string,
      'get' | 'put' | 'post',
      number,
      'AccountChangedError' | 'ApiError',
      Partial<ApiClientOptions>,
    ]
  >([
    ['a read answered 503', 'get', 503, 'AccountChangedError', {}],
    ['a write answered 503', 'put', 503, 'ApiError', {}],
    [
      'a write answered 429',
      'post',
      429,
      'AccountChangedError',
      {
        rateLimit: {
          retries: 1,
          maxWaitMs: 50,
          baseWaitMs: 1,
          replayUnsafe: true,
        },
      },
    ],
  ])(
    'never resends a request made while loading as another account: %s',
    async (_name, method, status, rejection, options) => {
      const loading = deferred<Response>();
      const first = deferred<Response>();
      const { fetch, to } = server({
        [REFRESH]: () => loading.promise,
        [LOGIN]: () => session('ben'),
        [NOTES]: (call) => (call === 0 ? first.promise : json({})),
      });
      const auth = authOver(fetch);
      const api = createApiClient({
        baseUrl: BASE_URL,
        fetch,
        auth,
        retryBaseDelayMs: 1,
        ...options,
      });
      const started = auth.initialize();
      const request = api[method](NOTES);
      const settled = request.catch((error: unknown) => error);
      loading.resolve(session('ann'));
      await started;
      await vi.waitFor(() => {
        expect(to(NOTES)).toHaveLength(1);
      });
      await auth.login(CREDENTIALS);

      first.resolve(json({}, status));

      await expect(settled).resolves.toMatchObject({ name: rejection });
      expect(to(NOTES).map((sent) => sent.authorization)).toEqual([
        `Bearer ${tokenFor('ann')}`,
      ]);
    }
  );

  it('does not report a late 401 as the current session being refused', async () => {
    const first = deferred<Response>();
    const onUnauthorized = vi.fn();
    const { fetch, to } = server({
      [REFRESH]: () => session('ann'),
      [LOGIN]: () => session('ben'),
      [NOTES]: () => first.promise,
    });
    const auth = authOver(fetch);
    const api = createApiClient({
      baseUrl: BASE_URL,
      fetch,
      auth,
      onUnauthorized,
    });
    await auth.initialize();
    const settled = api.get(NOTES).catch((error: unknown) => error);
    await vi.waitFor(() => {
      expect(to(NOTES)).toHaveLength(1);
    });
    await auth.login(CREDENTIALS);

    first.resolve(json({}, 401));

    const error = await settled;
    expect(error).toBeInstanceOf(AccountChangedError);
    expect(error).toMatchObject({ cause: expect.any(ApiError) as ApiError });
    expect(onUnauthorized).not.toHaveBeenCalled();
    expect(to(NOTES)).toHaveLength(1);
    expect(to(REFRESH)).toHaveLength(1);
  });
});
