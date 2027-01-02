import { AccountChangedError, createApiClient } from '@webbpulse/api-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createAuthClient,
  type AuthClient,
  type AuthClientOptions,
} from './auth-client.js';
import type { AuthSessionEndedError } from './errors.js';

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

/** An unsigned JWT for an account, distinct for each `serial`. */
function tokenFor(accountId: string, serial = 0): string {
  const encode = (value: unknown): string =>
    btoa(JSON.stringify(value)).replace(/=+$/, '');
  return `${encode({ alg: 'none' })}.${encode({ sub: accountId, serial })}.x`;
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
      [REFRESH]: (call) => session(call === 0 ? 'ann' : 'ben'),
      [LOGOUT]: () => json({}),
    });
    const auth = authOver(fetch);
    await auth.initialize();
    await auth.logout();
    expect(auth.getAccountId()).toBeNull();

    await auth.initialize();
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

  it('does not check tokens that never named an account', async () => {
    const { fetch } = server({
      [REFRESH]: (call) => json({ access_token: `opaque-${String(call)}` }),
    });
    const auth = authOver(fetch);
    await auth.initialize();
    await expect(auth.refresh()).resolves.toBe('opaque-1');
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
    const api = createApiClient({ baseUrl: BASE_URL, fetch, auth });
    await auth.initialize();

    const writes = await Promise.allSettled([
      api.post(NOTES, { text: 'one' }),
      api.post(NOTES, { text: 'two' }),
    ]);

    expect(writes.map((write) => write.status)).toEqual([
      'rejected',
      'rejected',
    ]);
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
});
