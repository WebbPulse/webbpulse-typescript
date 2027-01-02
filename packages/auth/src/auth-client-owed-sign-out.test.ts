import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthClient, receiveBootData } from './auth-client.js';
import { readOwedSignOut, saveOwedSignOut } from './owed-sign-out.js';

const BASE_URL = 'https://api.example.test';
const REFRESH = '/api/auth/refresh';
const LOGIN = '/api/auth/login';
const LOGOUT = '/api/auth/logout';
const LOGOUT_ALL = '/api/auth/logout-all';
const CREDENTIALS = { email: 'ann@example.test', password: 'pw' };
const DAY_MS = 86_400_000;

type Answer = Response | Error | Promise<Response>;
type Routes = Record<string, (call: number, signal: AbortSignal) => Answer>;

/** An unsigned token naming an account and, when given, a session. */
function tokenFor(sub: string | null, sid?: string): string {
  const part = (value: unknown): string =>
    btoa(JSON.stringify(value)).replace(/=+$/, '');
  return `${part({ alg: 'none' })}.${part({
    ...(sub === null ? {} : { sub }),
    ...(sid === undefined ? {} : { sid }),
  })}.x`;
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

/** A token answer. */
function session(sub: string | null, sid?: string): Response {
  return json({
    access_token: tokenFor(sub, sid),
    expires_in: 900,
    boot: { sub },
  });
}

/** The answer that the same sign-out may be sent again. */
function incomplete(headers: Record<string, string> = {}): Response {
  return json(
    {
      success: false,
      status: 503,
      message: 'Signing out did not finish. Try again.',
      request_id: 'r1',
      error_code: 'SIGN_OUT_INCOMPLETE',
    },
    503,
    headers
  );
}

/** A request that only ends when it is aborted. */
function hanging(signal: AbortSignal): Promise<Response> {
  return new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => {
      reject(new DOMException('Aborted', 'AbortError'));
    });
  });
}

/** Web Locks for the tabs of one test, with `steal`. */
function fakeLocks(): {
  request: (
    name: string,
    second: { steal?: boolean } | (() => Promise<unknown>),
    third?: () => Promise<unknown>
  ) => Promise<unknown>;
} {
  let holder: { lose: () => void } | null = null;
  const queue: (() => void)[] = [];
  const grant = (callback: () => Promise<unknown>): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const mine = {
        lose: (): void => {
          reject(new DOMException('Stolen', 'AbortError'));
        },
      };
      holder = mine;
      const done = (): void => {
        if (holder === mine) {
          holder = null;
          queue.shift()?.();
        }
      };
      callback()
        .then(resolve, reject)
        .finally(done)
        .catch(() => undefined);
    });
  return {
    request: (_name, second, third) => {
      const callback = typeof second === 'function' ? second : third;
      if (callback === undefined) {
        return Promise.reject(new TypeError('No callback.'));
      }
      if (typeof second !== 'function' && second.steal === true) {
        holder?.lose();
        return grant(callback);
      }
      if (holder === null) {
        return grant(callback);
      }
      return new Promise((resolve, reject) => {
        queue.push(() => {
          grant(callback).then(resolve, reject);
        });
      });
    },
  };
}

/** One tab: an auth client and every request it sends. */
function tab(routes: Routes): {
  auth: AuthClient;
  to: (path: string) => (string | null)[];
  onSessionEnded: ReturnType<typeof vi.fn>;
  boot: ReturnType<typeof vi.fn>;
  statuses: string[];
} {
  const sent: { path: string; authorization: string | null }[] = [];
  const to = (path: string): (string | null)[] =>
    sent.filter((one) => one.path === path).map((one) => one.authorization);
  const onSessionEnded = vi.fn();
  const boot = vi.fn();
  const auth = new AuthClient({
    baseUrl: BASE_URL,
    onSessionEnded,
    bootData: receiveBootData({
      parse: (value: unknown) => value,
      onBoot: boot,
    }),
    clientOptions: {
      retries: 0,
      fetch: (input, init) => {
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
        const answer = route(
          call,
          init?.signal ?? new AbortController().signal
        );
        return answer instanceof Error
          ? Promise.reject(answer)
          : Promise.resolve(answer);
      },
    },
  });
  const statuses: string[] = [];
  auth.subscribe((state) => {
    statuses.push(state.status);
  });
  return { auth, to, onSessionEnded, boot, statuses };
}

/** Lets settled promises run without moving the clock. */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

/** A bearer header for a token. */
function bearer(sub: string, sid?: string): string {
  return `Bearer ${tokenFor(sub, sid)}`;
}

let stored: Map<string, string>;

beforeEach(() => {
  vi.useFakeTimers();
  stored = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => {
      stored.set(key, value);
    },
    removeItem: (key: string) => {
      stored.delete(key);
    },
  });
  vi.stubGlobal('navigator', { locks: fakeLocks() });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const FAILURES: [string, () => Answer][] = [
  ['a 429', () => json({}, 429, { 'retry-after': '60' })],
  ['a 503 without the code', () => json({}, 503)],
  ['a 500', () => json({}, 500)],
  ['no network', () => new TypeError('Failed to fetch')],
];

describe('a sign-out the server does not confirm', () => {
  it.each(FAILURES)(
    'is reported and never repeated from this page after %s',
    async (_name, failure) => {
      const { auth, to, onSessionEnded } = tab({
        [LOGIN]: () => session('ann', 's1'),
        [LOGOUT]: failure,
      });
      await auth.login(CREDENTIALS);

      await expect(auth.logout()).resolves.toBe('unconfirmed');

      expect(auth.getState()).toMatchObject({
        status: 'anonymous',
        hasAccessToken: false,
        signOutUnconfirmed: true,
      });
      expect(onSessionEnded).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(DAY_MS);
      expect(to(LOGOUT)).toHaveLength(1);
    }
  );

  it.each(FAILURES)(
    'ends the same session on the next page load after %s',
    async (_name, failure) => {
      const first = tab({
        [LOGIN]: () => session('ann', 's1'),
        [LOGOUT]: failure,
      });
      await first.auth.login(CREDENTIALS);
      await first.auth.logout();
      first.auth.dispose();

      const next = tab({
        [REFRESH]: () => session('ann', 's1'),
        [LOGOUT]: () => json({ signed_out: true }),
      });
      await expect(next.auth.initialize()).resolves.toBeNull();

      expect(next.to(LOGOUT)).toEqual([bearer('ann', 's1')]);
      expect(next.auth.getState()).toMatchObject({
        status: 'anonymous',
        user: null,
        signOutUnconfirmed: false,
      });
      expect(next.statuses).not.toContain('authenticated');
      expect(next.boot).not.toHaveBeenCalled();
      expect(next.auth.getAccountId()).toBeNull();
      expect(next.onSessionEnded).not.toHaveBeenCalled();
      expect(stored.size).toBe(0);
    }
  );

  it('keeps nothing but the session id, the time and whether to repeat', async () => {
    const { auth } = tab({
      [LOGIN]: () => session('ann', 's1'),
      [LOGOUT]: () => json({}, 500),
    });
    await auth.login(CREDENTIALS);
    await auth.logout();

    expect(
      [...stored.values()].map((value): unknown => JSON.parse(value))
    ).toEqual([
      { sessionId: 's1', requestedAt: Date.now(), repeatable: false },
    ]);
  });

  it('is finished on the next page load when the page went away unanswered', async () => {
    const first = tab({
      [LOGIN]: () => session('ann', 's1'),
      [LOGOUT]: (_call, signal) => hanging(signal),
    });
    await first.auth.login(CREDENTIALS);
    void first.auth.logout();
    await settle();
    expect(first.to(LOGOUT)).toHaveLength(1);

    const next = tab({
      [REFRESH]: () => session('ann', 's1'),
      [LOGOUT]: () => json({ signed_out: true }),
    });
    await expect(next.auth.initialize()).resolves.toBeNull();

    expect(next.to(LOGOUT)).toEqual([bearer('ann', 's1')]);
    expect(next.auth.getState().status).toBe('anonymous');
    expect(next.statuses).not.toContain('authenticated');
    expect(next.boot).not.toHaveBeenCalled();
    expect(stored.size).toBe(0);
  });

  it('is sent once when a refresh of the same tab answers meanwhile', async () => {
    let answerRefresh = (): void => undefined;
    let answerSignOut = (): void => undefined;
    const { auth, to, onSessionEnded } = tab({
      [LOGIN]: () => session('ann', 's1'),
      [REFRESH]: () =>
        new Promise((resolve) => {
          answerRefresh = (): void => {
            resolve(session('ann', 's1'));
          };
        }),
      [LOGOUT]: () =>
        new Promise((resolve) => {
          answerSignOut = (): void => {
            resolve(json({ signed_out: true }));
          };
        }),
    });
    await auth.login(CREDENTIALS);
    const refreshing = auth.refresh();
    const signingOut = auth.logout();
    await settle();
    answerRefresh();
    await refreshing;
    answerSignOut();

    await expect(signingOut).resolves.toBe('confirmed');
    expect(to(LOGOUT)).toHaveLength(1);
    expect(onSessionEnded).toHaveBeenCalledOnce();
    expect(auth.getAccessToken()).toBeNull();
    expect(stored.size).toBe(0);
  });

  it('is settled by a 401 when the server had ended the session unanswered', async () => {
    const first = tab({
      [LOGIN]: () => session('ann', 's1'),
      [LOGOUT]: (_call, signal) => hanging(signal),
    });
    await first.auth.login(CREDENTIALS);
    void first.auth.logout();
    await settle();

    const next = tab({ [REFRESH]: () => json({}, 401) });
    await next.auth.initialize();

    expect(next.auth.getState().signOutUnconfirmed).toBe(false);
    expect(stored.size).toBe(0);
  });

  it('stays settled when a sign-in elsewhere overtakes a request that then fails', async () => {
    let fail = (): void => undefined;
    const first = tab({
      [LOGIN]: () => session('ann', 's1'),
      [LOGOUT]: () =>
        new Promise((_resolve, reject) => {
          fail = (): void => {
            reject(new TypeError('Failed to fetch'));
          };
        }),
    });
    await first.auth.login(CREDENTIALS);
    const signingOut = first.auth.logout();
    await settle();
    expect(stored.size).toBe(1);

    const second = tab({ [LOGIN]: () => session('bob', 's2') });
    await second.auth.login(CREDENTIALS);
    fail();

    await expect(signingOut).resolves.toBe('unconfirmed');
    expect(stored.size).toBe(0);
  });

  it('remembers nothing for an aborted request and keeps an earlier marker', async () => {
    const { auth } = tab({
      [LOGIN]: () => session('ann', 's1'),
      [LOGOUT]: () => new DOMException('Aborted', 'AbortError'),
    });
    await auth.login(CREDENTIALS);
    await expect(auth.logout()).resolves.toBe('unconfirmed');
    expect(stored.size).toBe(0);

    const earlier = { sessionId: 's0', requestedAt: 1, repeatable: false };
    saveOwedSignOut(BASE_URL, { ...earlier, requestedAt: Date.now() });
    await auth.logout();
    expect(readOwedSignOut(BASE_URL)?.sessionId).toBe('s0');
  });

  it('remembers nothing when no session id was ever seen', async () => {
    const { auth } = tab({
      [LOGIN]: () => session('ann'),
      [LOGOUT]: () => incomplete(),
    });
    await auth.login(CREDENTIALS);

    await expect(auth.logout()).resolves.toBe('unconfirmed');
    expect(stored.size).toBe(0);
  });

  it('signs out without throwing when storage is blocked', async () => {
    const blocked = (): never => {
      throw new DOMException('Blocked', 'SecurityError');
    };
    vi.stubGlobal('localStorage', {
      getItem: blocked,
      setItem: blocked,
      removeItem: blocked,
    });
    const { auth, to } = tab({
      [LOGIN]: () => session('ann', 's1'),
      [LOGOUT]: () => incomplete(),
    });
    await auth.login(CREDENTIALS);

    await expect(auth.logout()).resolves.toBe('unconfirmed');
    expect(auth.getState().status).toBe('anonymous');
    await vi.advanceTimersByTimeAsync(DAY_MS);
    expect(to(LOGOUT)).toHaveLength(1);
  });

  it('says when only some sessions of the account were ended', async () => {
    const { auth } = tab({
      [LOGIN]: () => session('ann', 's1'),
      [LOGOUT_ALL]: () => json({ signed_out: true, partial: true }),
    });
    await auth.login(CREDENTIALS);

    await expect(auth.logout({ everywhere: true })).resolves.toBe('partial');
    expect(auth.getState().signOutUnconfirmed).toBe(false);
  });
});

describe('after any sign-out', () => {
  it('sends no refresh until someone signs in', async () => {
    const { auth, to } = tab({
      [LOGIN]: () => session('ann', 's1'),
      [LOGOUT]: () => json({ signed_out: true }),
      [REFRESH]: () => session('ann', 's1'),
    });
    await auth.login(CREDENTIALS);
    await expect(auth.logout()).resolves.toBe('confirmed');

    await expect(auth.refresh()).resolves.toBeNull();
    await expect(auth.initialize()).resolves.toBeNull();
    expect(to(REFRESH)).toHaveLength(0);

    await auth.login(CREDENTIALS);
    await auth.refresh();
    expect(to(REFRESH)).toHaveLength(1);
  });
});

describe('a sign-out the server says may be repeated', () => {
  it('is sent again with the same token until it is confirmed', async () => {
    const { auth, to, onSessionEnded } = tab({
      [LOGIN]: () => session('ann', 's1'),
      [LOGOUT]: (call) =>
        call < 2 ? incomplete() : json({ signed_out: true }),
    });
    await auth.login(CREDENTIALS);
    await expect(auth.logout()).resolves.toBe('unconfirmed');
    expect(auth.getAccessToken()).toBeNull();

    await vi.advanceTimersByTimeAsync(5_000);
    expect(auth.getState().signOutUnconfirmed).toBe(true);
    await vi.advanceTimersByTimeAsync(20_000);

    expect(to(LOGOUT)).toEqual(Array(3).fill(bearer('ann', 's1')));
    expect(auth.getState().signOutUnconfirmed).toBe(false);
    expect(onSessionEnded).toHaveBeenCalledOnce();
    expect(stored.size).toBe(0);
  });

  it('never goes before Retry-After', async () => {
    const { auth, to } = tab({
      [LOGIN]: () => session('ann', 's1'),
      [LOGOUT]: () => incomplete({ 'retry-after': '90' }),
    });
    await auth.login(CREDENTIALS);
    await auth.logout();

    await vi.advanceTimersByTimeAsync(89_999);
    expect(to(LOGOUT)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(to(LOGOUT)).toHaveLength(2);
  });

  it('stops after a few tries and leaves the rest to the next page load', async () => {
    const { auth, to } = tab({
      [LOGIN]: () => session('ann', 's1'),
      [LOGOUT]: () => incomplete(),
    });
    await auth.login(CREDENTIALS);
    await auth.logout();

    await vi.advanceTimersByTimeAsync(DAY_MS);
    expect(to(LOGOUT)).toHaveLength(4);
    expect(auth.getState().signOutUnconfirmed).toBe(true);
    expect(readOwedSignOut(BASE_URL)?.sessionId).toBe('s1');
  });

  it.each([
    ['without Web Locks', {}],
    [
      'when the lock is refused',
      {
        locks: {
          request: () =>
            Promise.reject(new DOMException('Denied', 'SecurityError')),
        },
      },
    ],
  ])('is not sent again %s', async (_name, navigator) => {
    vi.stubGlobal('navigator', navigator);
    const { auth, to } = tab({
      [LOGIN]: () => session('ann', 's1'),
      [LOGOUT]: () => incomplete(),
    });
    await auth.login(CREDENTIALS);
    await expect(auth.logout()).resolves.toBe('unconfirmed');

    await vi.advanceTimersByTimeAsync(DAY_MS);
    expect(to(LOGOUT)).toHaveLength(1);
  });

  it.each(['ann', 'bob'])(
    'stops when %s signs in on this page',
    async (account) => {
      const { auth, to } = tab({
        [LOGIN]: (call) =>
          call === 0 ? session('ann', 's1') : session(account, 's2'),
        [LOGOUT]: () => incomplete(),
      });
      await auth.login(CREDENTIALS);
      await auth.logout();
      await auth.login(CREDENTIALS);

      await vi.advanceTimersByTimeAsync(600_000);
      expect(to(LOGOUT)).toHaveLength(1);
      expect(auth.getState()).toMatchObject({
        status: 'authenticated',
        signOutUnconfirmed: false,
      });
    }
  );

  it('stops when someone signs in from another tab', async () => {
    const { auth, to } = tab({
      [LOGIN]: () => session('ann', 's1'),
      [LOGOUT]: () => incomplete(),
    });
    await auth.login(CREDENTIALS);
    await auth.logout();
    const other = tab({ [LOGIN]: () => session('ann', 's2') });
    await other.auth.login(CREDENTIALS);

    await vi.advanceTimersByTimeAsync(600_000);
    expect(to(LOGOUT)).toHaveLength(1);
    expect(auth.getState().signOutUnconfirmed).toBe(true);
  });

  it('gives way to a sign-in in another tab while it is being sent', async () => {
    let aborted = false;
    const { auth } = tab({
      [LOGIN]: () => session('ann', 's1'),
      [LOGOUT]: (call, signal) => {
        if (call === 0) {
          return incomplete();
        }
        signal.addEventListener('abort', () => {
          aborted = true;
        });
        return hanging(signal);
      },
    });
    await auth.login(CREDENTIALS);
    await auth.logout();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(aborted).toBe(false);

    const other = tab({ [LOGIN]: () => session('bob', 's2') });
    await expect(other.auth.login(CREDENTIALS)).resolves.toMatchObject({
      mfaRequired: false,
    });
    expect(aborted).toBe(true);
  });

  it('goes on after a failed password attempt', async () => {
    const { auth, to } = tab({
      [LOGIN]: (call) => (call === 0 ? session('ann', 's1') : json({}, 401)),
      [LOGOUT]: (call) => (call === 0 ? incomplete() : json({})),
    });
    await auth.login(CREDENTIALS);
    await auth.logout();
    await expect(auth.login(CREDENTIALS)).rejects.toThrow();
    expect(auth.getState()).toMatchObject({
      status: 'anonymous',
      signOutUnconfirmed: true,
    });

    await vi.advanceTimersByTimeAsync(5_000);
    expect(to(LOGOUT)).toHaveLength(2);
    expect(auth.getState().signOutUnconfirmed).toBe(false);
  });
});

describe('a page load that still owes a sign-out', () => {
  beforeEach(() => {
    saveOwedSignOut(BASE_URL, {
      sessionId: 's1',
      requestedAt: Date.now(),
      repeatable: false,
    });
  });

  it('loads a different session and leaves it alone', async () => {
    const { auth, to, boot } = tab({
      [REFRESH]: () => session('ann', 's2'),
    });
    await auth.initialize();

    expect(auth.getState()).toMatchObject({
      status: 'authenticated',
      signOutUnconfirmed: false,
    });
    expect(boot).toHaveBeenCalledOnce();
    expect(to(LOGOUT)).toHaveLength(0);
    expect(stored.size).toBe(0);
  });

  it('ends a session whose token names no session, once', async () => {
    const routes: Routes = {
      [REFRESH]: () => session('ann'),
      [LOGOUT]: () => json({ signed_out: true }),
    };
    const first = tab(routes);
    await first.auth.initialize();
    expect(first.to(LOGOUT)).toHaveLength(1);
    expect(first.auth.getState().status).toBe('anonymous');

    const next = tab(routes);
    await next.auth.initialize();
    expect(next.to(LOGOUT)).toHaveLength(0);
    expect(next.auth.getState().status).toBe('authenticated');
  });

  it('signs out first, then refuses a token that names no account', async () => {
    const { auth, to } = tab({
      [REFRESH]: () => session(null, 's1'),
      [LOGOUT]: () => json({ signed_out: true }),
    });
    await auth.initialize();

    expect(to(LOGOUT)).toHaveLength(1);
    expect(auth.getState()).toMatchObject({
      status: 'anonymous',
      error: { reason: 'account-unknown' },
    });
  });

  it('drops the marker quietly when the session is already gone', async () => {
    const { auth, to } = tab({ [REFRESH]: () => json({}, 401) });
    await auth.initialize();

    expect(auth.getState()).toMatchObject({
      status: 'anonymous',
      signOutUnconfirmed: false,
    });
    expect(to(LOGOUT)).toHaveLength(0);
    expect(stored.size).toBe(0);
  });

  it.each([
    ['a 429', (): Answer => json({}, 429, { 'retry-after': '30' })],
    ['a 503', (): Answer => json({}, 503)],
    ['no network', (): Answer => new TypeError('Failed to fetch')],
  ])(
    'stays signed out through %s and ends the session once the server answers',
    async (_name, failure) => {
      const { auth, to, statuses } = tab({
        [REFRESH]: (call) => (call === 0 ? failure() : session('ann', 's1')),
        [LOGOUT]: () => json({ signed_out: true }),
      });
      await expect(auth.initialize()).resolves.toBeNull();
      expect(auth.getState()).toMatchObject({
        status: 'anonymous',
        signOutUnconfirmed: true,
      });
      expect(readOwedSignOut(BASE_URL)?.sessionId).toBe('s1');

      const before = statuses.length;
      await vi.advanceTimersByTimeAsync(30_000);
      expect(to(REFRESH)).toHaveLength(2);
      expect(to(LOGOUT)).toHaveLength(1);
      expect(new Set(statuses.slice(before))).toEqual(new Set(['anonymous']));
      expect(auth.getState().signOutUnconfirmed).toBe(false);
    }
  );

  it('keeps the marker through a 500 on the refresh', async () => {
    const { auth } = tab({ [REFRESH]: () => json({}, 500) });
    await auth.initialize();

    expect(auth.getState()).toMatchObject({
      status: 'anonymous',
      signOutUnconfirmed: true,
    });
    expect(readOwedSignOut(BASE_URL)?.sessionId).toBe('s1');
  });

  it.each(FAILURES)(
    'stays signed out and unconfirmed when the sign-out meets %s',
    async (_name, failure) => {
      const { auth, to, statuses } = tab({
        [REFRESH]: () => session('ann', 's1'),
        [LOGOUT]: failure,
      });
      await auth.initialize();

      expect(auth.getState()).toMatchObject({
        status: 'anonymous',
        signOutUnconfirmed: true,
      });
      expect(auth.getAccessToken()).toBeNull();
      expect(statuses).not.toContain('authenticated');
      await vi.advanceTimersByTimeAsync(DAY_MS);
      expect(to(LOGOUT)).toHaveLength(1);
      expect(to(REFRESH)).toHaveLength(1);
      expect(readOwedSignOut(BASE_URL)?.sessionId).toBe('s1');
    }
  );

  it('repeats the sign-out from the new page when the server allows it', async () => {
    const { auth, to } = tab({
      [REFRESH]: () => session('ann', 's1'),
      [LOGOUT]: (call) => (call === 0 ? incomplete() : json({})),
    });
    await auth.initialize();
    await vi.advanceTimersByTimeAsync(5_000);

    expect(to(LOGOUT)).toHaveLength(2);
    expect(auth.getState().signOutUnconfirmed).toBe(false);
  });

  it('works without Web Locks', async () => {
    vi.stubGlobal('navigator', {});
    const { auth, to } = tab({
      [REFRESH]: () => session('ann', 's1'),
      [LOGOUT]: () => json({ signed_out: true }),
    });
    await auth.initialize();

    expect(to(LOGOUT)).toHaveLength(1);
    expect(auth.getState().status).toBe('anonymous');
  });

  it('is sent once by two tabs loading together', async () => {
    let ended = false;
    const routes: Routes = {
      [REFRESH]: () => (ended ? json({}, 401) : session('ann', 's1')),
      [LOGOUT]: () => {
        ended = true;
        return json({ signed_out: true });
      },
    };
    const one = tab(routes);
    const two = tab(routes);
    await Promise.all([one.auth.initialize(), two.auth.initialize()]);

    expect(one.to(LOGOUT).length + two.to(LOGOUT).length).toBe(1);
    expect(one.auth.getState().status).toBe('anonymous');
    expect(two.auth.getState().status).toBe('anonymous');
  });

  it('never holds up a sign-in', async () => {
    const { auth } = tab({
      [REFRESH]: () => session('ann', 's1'),
      [LOGOUT]: (_call, signal) => hanging(signal),
      [LOGIN]: () => session('bob', 's2'),
    });
    const loading = auth.initialize();
    await settle();

    await auth.login(CREDENTIALS);
    await loading;
    expect(auth.getState()).toMatchObject({
      status: 'authenticated',
      signOutUnconfirmed: false,
    });
    expect(auth.getAccountId()).toBe('bob');
    expect(stored.size).toBe(0);
  });

  it('forgets a sign-out older than any session', async () => {
    saveOwedSignOut(BASE_URL, {
      sessionId: 's1',
      requestedAt: Date.now() - 90 * DAY_MS - 1,
      repeatable: false,
    });
    const { auth, to } = tab({ [REFRESH]: () => session('ann', 's1') });
    await auth.initialize();

    expect(to(LOGOUT)).toHaveLength(0);
    expect(auth.getState().status).toBe('authenticated');
  });
});

describe('another tab still open on the signed-out session', () => {
  it('ends the session at its next refresh', async () => {
    const first = tab({
      [LOGIN]: () => session('ann', 's1'),
      [LOGOUT]: () => json({}, 500),
    });
    const second = tab({
      [REFRESH]: () => session('ann', 's1'),
      [LOGOUT]: () => json({ signed_out: true }),
    });
    await first.auth.login(CREDENTIALS);
    await second.auth.initialize();
    expect(second.auth.getState().status).toBe('authenticated');
    await first.auth.logout();

    await expect(second.auth.refresh()).resolves.toBeNull();
    expect(second.to(LOGOUT)).toEqual([bearer('ann', 's1')]);
    expect(second.auth.getState().status).toBe('anonymous');
    expect(second.onSessionEnded).toHaveBeenCalledOnce();
  });
});
