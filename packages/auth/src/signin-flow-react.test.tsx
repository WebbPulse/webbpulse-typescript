import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi, type Mock } from 'vitest';

import { createAuthClient } from './auth-client.js';
import { type SignInFlowOptions, createAuthContext } from './react.js';
import { stubAccessToken } from './testing-fetch.js';

const A1 = stubAccessToken('user-1', 'a1');

interface User {
  id: string;
  email: string;
}

const typed = createAuthContext<User>();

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

type Route = (call: number, init: RequestInit) => Response | Error;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** The envelope `webbpulse.http.error_body` renders on every refusal. */
function envelope(status: number, code: string, message: string): Response {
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

/** A login that stops at an MFA challenge listing `factors`. */
function challenge(factors: string[], ticket = 'tkt'): Response {
  return jsonResponse({ mfa_required: true, mfa_ticket: ticket, factors });
}

/** A login leg that issued a session for Alice. */
function signedIn(): Response {
  return jsonResponse({ access_token: A1, expires_in: 600, user: ALICE });
}

/** A fetch stub routed by URL suffix, longest match first. */
function routedFetch(routes: { [pathSuffix: string]: Route }): Mock {
  const counts = new Map<string, number>();
  return vi.fn((url: string | URL, init: RequestInit = {}) => {
    const href = typeof url === 'string' ? url : url.href;
    const key = Object.keys(routes)
      .sort((a, b) => b.length - a.length)
      .find((suffix) => href.includes(suffix));
    const handler = key === undefined ? undefined : routes[key];
    if (key === undefined || handler === undefined) {
      return Promise.reject(new Error(`No route stubbed for ${href}`));
    }
    const seen = counts.get(key) ?? 0;
    counts.set(key, seen + 1);
    const result = handler(seen, init);
    return result instanceof Error
      ? Promise.reject(result)
      : Promise.resolve(result);
  });
}

/** A stub authenticator; `get` resolves a plain JSON assertion by default. */
function stubWebAuthn(get?: () => Promise<unknown>): {
  create: Mock;
  get: Mock;
} {
  return {
    create: vi.fn(() => Promise.resolve({ id: 'cred_1', type: 'public-key' })),
    get: vi.fn(
      get ?? (() => Promise.resolve({ id: 'cred_1', type: 'public-key' }))
    ),
  };
}

/** The passkey MFA routes answering a fresh challenge and a session. */
const PASSKEY_ROUTES: { [suffix: string]: Route } = {
  '/api/auth/login/mfa/passkey/options': () =>
    jsonResponse({
      challenge_id: 'ch_1',
      publicKey: { userVerification: 'required' },
    }),
  '/api/auth/login/mfa/passkey/verify': () => signedIn(),
};

/** The JSON body of the first call to a route. */
function bodyOf(fetchMock: Mock, suffix: string): unknown {
  const call = fetchMock.mock.calls.find((entry) =>
    String(entry[0]).endsWith(suffix)
  );
  const init: unknown = call?.[1];
  if (
    typeof init !== 'object' ||
    init === null ||
    !('body' in init) ||
    typeof init.body !== 'string'
  ) {
    return undefined;
  }
  return JSON.parse(init.body);
}

/** Renders the flow against a real client over a stubbed fetch. */
function renderFlow(
  routes: { [suffix: string]: Route },
  options: SignInFlowOptions<User> = {},
  webAuthn = stubWebAuthn()
) {
  const fetchMock = routedFetch(routes);
  const client = createAuthClient<User>({
    parseUser,
    baseUrl: 'https://api.example.test',
    disableProactiveRefresh: true,
    clientOptions: { fetch: fetchMock, retries: 0 },
    webAuthn,
  });
  function Wrapper({ children }: { children: ReactNode }): ReactNode {
    return (
      <typed.AuthProvider client={client} initializeOnMount={false}>
        {children}
      </typed.AuthProvider>
    );
  }
  const view = renderHook(() => typed.useSignInFlow(options), {
    wrapper: Wrapper,
  });
  return { ...view, client, fetchMock, webAuthn };
}

describe('useSignInFlow', () => {
  it('starts at the credentials stage', () => {
    const { result } = renderFlow({});

    expect(result.current).toMatchObject({
      stage: { kind: 'credentials' },
      busy: false,
      error: null,
      message: null,
    });
  });

  it('signs a password-only account straight in', async () => {
    const onDone = vi.fn();
    const { result, client, fetchMock } = renderFlow(
      { '/api/auth/login': () => signedIn() },
      { onDone }
    );

    await act(() =>
      result.current.submitPassword(' alice@example.test ', 'pw')
    );

    expect(result.current.stage).toEqual({ kind: 'done' });
    expect(result.current.busy).toBe(false);
    expect(result.current.error).toBeNull();
    expect(onDone).toHaveBeenCalledExactlyOnceWith(ALICE);
    expect(client.getAccessToken()).toBe(A1);
    expect(bodyOf(fetchMock, '/api/auth/login')).toEqual({
      email: 'alice@example.test',
      password: 'pw',
    });
  });

  it('reports invalid credentials as a code and stays on credentials', async () => {
    const onDone = vi.fn();
    const { result } = renderFlow(
      {
        '/api/auth/login': () =>
          envelope(
            401,
            'INVALID_CREDENTIALS',
            'Email or password is incorrect.'
          ),
      },
      { onDone }
    );

    await act(() => result.current.submitPassword('alice@example.test', 'no'));

    expect(result.current).toMatchObject({
      stage: { kind: 'credentials' },
      busy: false,
      error: 'INVALID_CREDENTIALS',
      message: 'Email or password is incorrect.',
    });
    expect(onDone).not.toHaveBeenCalled();
  });

  it('reports a failure outside the contract with a message and no code', async () => {
    const { result } = renderFlow({
      '/api/auth/login': () => new TypeError('Failed to fetch'),
    });

    await act(() => result.current.submitPassword('alice@example.test', 'pw'));

    expect(result.current.stage).toEqual({ kind: 'credentials' });
    expect(result.current.error).toBeNull();
    expect(result.current.message).not.toBeNull();
  });

  it('finishes a TOTP account with a code', async () => {
    const onDone = vi.fn();
    const { result, fetchMock } = renderFlow(
      {
        '/api/auth/login': () => challenge(['totp']),
        '/api/auth/login/totp': () => signedIn(),
      },
      { onDone }
    );

    await act(() => result.current.submitPassword('alice@example.test', 'pw'));

    expect(result.current.stage).toEqual({
      kind: 'second-factor',
      ticket: 'tkt',
      factors: ['totp'],
    });
    expect(onDone).not.toHaveBeenCalled();

    await act(() => result.current.submitCode(' 123456 '));

    expect(result.current.stage).toEqual({ kind: 'done' });
    expect(onDone).toHaveBeenCalledExactlyOnceWith(ALICE);
    expect(bodyOf(fetchMock, '/api/auth/login/totp')).toEqual({
      mfa_ticket: 'tkt',
      code: '123456',
    });
  });

  it('keeps the second factor open after a rejected code', async () => {
    const { result } = renderFlow({
      '/api/auth/login': () => challenge(['totp']),
      '/api/auth/login/totp': () =>
        envelope(401, 'INVALID_MFA_CODE', 'That code is not valid.'),
    });

    await act(() => result.current.submitPassword('alice@example.test', 'pw'));
    await act(() => result.current.submitCode('000000'));

    expect(result.current).toMatchObject({
      stage: { kind: 'second-factor', ticket: 'tkt' },
      error: 'INVALID_MFA_CODE',
      message: 'That code is not valid.',
    });
  });

  it('accepts a recovery code through the code path', async () => {
    const onDone = vi.fn();
    const { result, fetchMock } = renderFlow(
      {
        '/api/auth/login': () => challenge(['totp']),
        '/api/auth/login/totp': () => signedIn(),
      },
      { onDone }
    );

    await act(() => result.current.submitPassword('alice@example.test', 'pw'));
    await act(() => result.current.submitCode('ABCD-EFGH-JKLM'));

    expect(result.current.stage).toEqual({ kind: 'done' });
    expect(onDone).toHaveBeenCalledExactlyOnceWith(ALICE);
    expect(bodyOf(fetchMock, '/api/auth/login/totp')).toEqual({
      mfa_ticket: 'tkt',
      code: 'ABCD-EFGH-JKLM',
    });
  });

  it('finishes a passkey second factor', async () => {
    const onDone = vi.fn();
    const { result, webAuthn, fetchMock } = renderFlow(
      {
        '/api/auth/login': () => challenge(['passkey']),
        ...PASSKEY_ROUTES,
      },
      { onDone }
    );

    await act(() => result.current.submitPassword('alice@example.test', 'pw'));

    expect(result.current.stage).toEqual({
      kind: 'second-factor',
      ticket: 'tkt',
      factors: ['passkey'],
    });

    await act(() => result.current.submitPasskey());

    expect(result.current.stage).toEqual({ kind: 'done' });
    expect(webAuthn.get).toHaveBeenCalledOnce();
    expect(onDone).toHaveBeenCalledExactlyOnceWith(ALICE);
    expect(bodyOf(fetchMock, '/api/auth/login/mfa/passkey/options')).toEqual({
      mfa_ticket: 'tkt',
    });
  });

  it('keeps the stage and reports nothing when the passkey prompt is dismissed', async () => {
    const dismissed = Object.assign(new Error('The operation was aborted.'), {
      name: 'NotAllowedError',
    });
    const { result } = renderFlow(
      {
        '/api/auth/login': () => challenge(['totp', 'passkey']),
        ...PASSKEY_ROUTES,
      },
      {},
      stubWebAuthn(() => Promise.reject(dismissed))
    );

    await act(() => result.current.submitPassword('alice@example.test', 'pw'));
    await act(() => result.current.submitPasskey());

    expect(result.current).toMatchObject({
      stage: {
        kind: 'second-factor',
        ticket: 'tkt',
        factors: ['totp', 'passkey'],
      },
      busy: false,
      error: null,
      message: null,
    });
  });

  it('reports an account with no passkey and stays on the second factor', async () => {
    const { result } = renderFlow({
      '/api/auth/login': () => challenge(['totp', 'passkey']),
      '/api/auth/login/mfa/passkey/options': () =>
        envelope(400, 'PASSKEY_NONE_REGISTERED', 'No passkey on this account.'),
    });

    await act(() => result.current.submitPassword('alice@example.test', 'pw'));
    await act(() => result.current.submitPasskey());

    expect(result.current).toMatchObject({
      stage: { kind: 'second-factor' },
      error: 'PASSKEY_NONE_REGISTERED',
      message: 'No passkey on this account.',
    });
  });

  it('restarts on an expired ticket answering a code', async () => {
    const onDone = vi.fn();
    const { result } = renderFlow(
      {
        '/api/auth/login': () => challenge(['totp']),
        '/api/auth/login/totp': () =>
          envelope(401, 'MFA_TICKET_INVALID', 'That sign-in attempt expired.'),
      },
      { onDone }
    );

    await act(() => result.current.submitPassword('alice@example.test', 'pw'));
    await act(() => result.current.submitCode('123456'));

    expect(result.current).toMatchObject({
      stage: { kind: 'credentials' },
      busy: false,
      error: 'MFA_TICKET_INVALID',
      message: 'That sign-in attempt expired.',
    });
    expect(onDone).not.toHaveBeenCalled();
  });

  it('restarts on an expired ticket answering a passkey', async () => {
    const { result } = renderFlow({
      '/api/auth/login': () => challenge(['passkey']),
      '/api/auth/login/mfa/passkey/options': () =>
        envelope(401, 'MFA_TICKET_INVALID', 'That sign-in attempt expired.'),
    });

    await act(() => result.current.submitPassword('alice@example.test', 'pw'));
    await act(() => result.current.submitPasskey());

    expect(result.current).toMatchObject({
      stage: { kind: 'credentials' },
      error: 'MFA_TICKET_INVALID',
      message: 'That sign-in attempt expired.',
    });
  });

  it('signs in again after an expired ticket restarted the flow', async () => {
    const { result } = renderFlow({
      '/api/auth/login': (call) =>
        challenge(['totp'], call === 0 ? 'stale' : 'fresh'),
      '/api/auth/login/totp': (call) =>
        call === 0
          ? envelope(401, 'MFA_TICKET_INVALID', 'That sign-in attempt expired.')
          : signedIn(),
    });

    await act(() => result.current.submitPassword('alice@example.test', 'pw'));
    await act(() => result.current.submitCode('123456'));
    await act(() => result.current.submitPassword('alice@example.test', 'pw'));

    expect(result.current.stage).toMatchObject({ ticket: 'fresh' });
    expect(result.current.error).toBeNull();

    await act(() => result.current.submitCode('123456'));

    expect(result.current.stage).toEqual({ kind: 'done' });
  });

  it('follows a second challenge after a code', async () => {
    const { result } = renderFlow({
      '/api/auth/login': () => challenge(['totp']),
      '/api/auth/login/totp': () => challenge(['passkey'], 'tkt_2'),
    });

    await act(() => result.current.submitPassword('alice@example.test', 'pw'));
    await act(() => result.current.submitCode('123456'));

    expect(result.current.stage).toEqual({
      kind: 'second-factor',
      ticket: 'tkt_2',
      factors: ['passkey'],
    });
  });

  it('offers every factor when the challenge names none it knows', async () => {
    const { result } = renderFlow({
      '/api/auth/login': () => challenge(['sms']),
    });

    await act(() => result.current.submitPassword('alice@example.test', 'pw'));

    expect(result.current.stage).toMatchObject({
      factors: ['totp', 'passkey'],
    });
  });

  it('continues from a challenge issued elsewhere', async () => {
    const onDone = vi.fn();
    const { result } = renderFlow(
      { '/api/auth/login/totp': () => signedIn() },
      { onDone }
    );

    act(() => {
      result.current.beginSecondFactor({ ticket: 'oauth_tkt' });
    });

    expect(result.current.stage).toEqual({
      kind: 'second-factor',
      ticket: 'oauth_tkt',
      factors: ['totp', 'passkey'],
    });

    await act(() => result.current.submitCode('123456'));

    expect(onDone).toHaveBeenCalledExactlyOnceWith(ALICE);
  });

  it('ignores a code submitted at the credentials stage', async () => {
    const { result, fetchMock } = renderFlow({});

    await act(() => result.current.submitCode('123456'));
    await act(() => result.current.submitPasskey());

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current.stage).toEqual({ kind: 'credentials' });
  });

  it('restart returns to credentials and clears the error', async () => {
    const { result } = renderFlow({
      '/api/auth/login': (call) =>
        call === 0
          ? challenge(['totp'])
          : envelope(401, 'INVALID_CREDENTIALS', 'Wrong.'),
    });

    await act(() => result.current.submitPassword('alice@example.test', 'pw'));
    act(() => {
      result.current.restart();
    });
    expect(result.current.stage).toEqual({ kind: 'credentials' });

    await act(() => result.current.submitPassword('alice@example.test', 'no'));
    expect(result.current.error).toBe('INVALID_CREDENTIALS');

    act(() => {
      result.current.restart();
    });
    expect(result.current).toMatchObject({
      stage: { kind: 'credentials' },
      error: null,
      message: null,
    });
  });

  it('restart drops an answer still in flight', async () => {
    let answer: (response: Response) => void = () => undefined;
    const onDone = vi.fn();
    const { result, fetchMock } = renderFlow({}, { onDone });
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        })
    );

    let submitted: Promise<void> = Promise.resolve();
    act(() => {
      submitted = result.current.submitPassword('alice@example.test', 'pw');
    });
    expect(result.current.busy).toBe(true);

    act(() => {
      result.current.restart();
    });
    expect(result.current.busy).toBe(false);

    await act(async () => {
      answer(challenge(['totp']));
      await submitted;
    });
    expect(result.current.stage).toEqual({ kind: 'credentials' });
    expect(onDone).not.toHaveBeenCalled();
  });

  it('ignores a second submit while one is in flight', async () => {
    let answer: (response: Response) => void = () => undefined;
    const { result, fetchMock } = renderFlow({});
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        })
    );

    let first: Promise<void> = Promise.resolve();
    act(() => {
      first = result.current.submitPassword('alice@example.test', 'pw');
    });
    await act(() => result.current.submitPassword('alice@example.test', 'pw'));

    expect(fetchMock).toHaveBeenCalledOnce();

    await act(async () => {
      answer(signedIn());
      await first;
    });
    expect(result.current.stage).toEqual({ kind: 'done' });
  });
});
