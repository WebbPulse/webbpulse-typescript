import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createApiClient,
  type ApiClientOptions,
  type AuthTokenProvider,
} from './client.js';
import { AccountChangedError, ApiError } from './errors.js';

/** A token provider whose account the test moves. */
class FakeAuth implements AuthTokenProvider {
  accountId: string | null = 'ann';
  readonly refresh = vi.fn(() => Promise.resolve(this.getAccessToken()));

  /** The current account's token. */
  getAccessToken(): string | null {
    return this.accountId === null ? null : `token-${this.accountId}`;
  }

  /** The current account. */
  getAccountId(): string | null {
    return this.accountId;
  }
}

function json(body: unknown, status = 200, headers = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

/** A client over `answer`, and the authorization header of each request. */
function clientOver(
  auth: AuthTokenProvider,
  answer: (call: number) => Response | Promise<Response>,
  options: Partial<ApiClientOptions> = {}
): { api: ReturnType<typeof createApiClient>; sent: (string | null)[] } {
  const sent: (string | null)[] = [];
  const api = createApiClient({
    baseUrl: 'https://api.example.test',
    auth,
    fetch: async (_, init) => {
      sent.push(new Headers(init?.headers).get('authorization'));
      return answer(sent.length - 1);
    },
    ...options,
  });
  return { api, sent };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('a request made under one account', () => {
  it.each(['ben', null])(
    'is not resent after a rate limit wait once the account is %s',
    async (next) => {
      vi.useFakeTimers();
      const auth = new FakeAuth();
      const { api, sent } = clientOver(
        auth,
        (call) =>
          call === 0 ? json({}, 429, { 'retry-after': '5' }) : json({}),
        { rateLimit: { maxWaitMs: 60_000, retries: 4, replayUnsafe: true } }
      );

      const write = expect(api.post('/notes', {})).rejects.toBeInstanceOf(
        AccountChangedError
      );
      await vi.advanceTimersByTimeAsync(1_000);
      auth.accountId = next;
      await vi.advanceTimersByTimeAsync(60_000);

      await write;
      expect(sent).toEqual(['Bearer token-ann']);
    }
  );

  it('is not resent by a transport retry', async () => {
    const auth = new FakeAuth();
    const { api, sent } = clientOver(
      auth,
      () => {
        auth.accountId = 'ben';
        return json({}, 503);
      },
      { retries: 2, retryBaseDelayMs: 1 }
    );
    await expect(api.get('/notes')).rejects.toBeInstanceOf(AccountChangedError);
    expect(sent).toEqual(['Bearer token-ann']);
  });

  it('is neither refreshed nor replayed on a 401', async () => {
    const auth = new FakeAuth();
    const { api, sent } = clientOver(auth, () => {
      auth.accountId = 'ben';
      return json({}, 401);
    });
    await expect(api.post('/notes', {})).rejects.toMatchObject({
      name: 'AccountChangedError',
      cause: expect.any(ApiError) as ApiError,
    });
    expect(auth.refresh).not.toHaveBeenCalled();
    expect(sent).toEqual(['Bearer token-ann']);
  });

  it('is replayed on a 401 while the account stays the same', async () => {
    const { api, sent } = clientOver(new FakeAuth(), (call) =>
      call === 0 ? json({}, 401) : json({})
    );
    await api.post('/notes', {});
    expect(sent).toEqual(['Bearer token-ann', 'Bearer token-ann']);
  });

  it('is sent when no account was known yet', async () => {
    const auth = new FakeAuth();
    auth.accountId = null;
    const booting: AuthTokenProvider = {
      getAccessToken: () => auth.getAccessToken(),
      getAccountId: () => auth.getAccountId(),
      refresh: auth.refresh,
      waitForToken: () => {
        auth.accountId = 'ann';
        return Promise.resolve(auth.getAccessToken());
      },
    };
    const { api, sent } = clientOver(booting, () => json({}));
    await api.get('/notes');
    expect(sent).toEqual(['Bearer token-ann']);
  });

  it('is tied to the account known when it is first sent', async () => {
    const auth = new FakeAuth();
    auth.accountId = null;
    const booting: AuthTokenProvider = {
      getAccessToken: () => auth.getAccessToken(),
      getAccountId: () => auth.getAccountId(),
      refresh: auth.refresh,
      waitForToken: () => {
        auth.accountId ??= 'ann';
        return Promise.resolve(auth.getAccessToken());
      },
    };
    const { api, sent } = clientOver(
      booting,
      () => {
        auth.accountId = 'ben';
        return json({}, 503);
      },
      { retryBaseDelayMs: 1 }
    );
    await expect(api.get('/notes')).rejects.toBeInstanceOf(AccountChangedError);
    expect(sent).toEqual(['Bearer token-ann']);
  });
});
