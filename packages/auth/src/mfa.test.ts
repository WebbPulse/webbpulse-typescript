import {
  ApiError,
  ApiNetworkError,
  ApiTimeoutError,
  createApiClient,
} from '@webbpulse/api-client';
import { describe, expect, it, vi, type Mock } from 'vitest';

import { createAuthClient, type AuthClient } from './auth-client.js';
import {
  PASSKEY_FACTOR,
  TOTP_FACTOR,
  classifyMfaError,
  classifyMfaRequestFailure,
  type MfaRequestFailed,
  type RecoveryCodesOutcome,
  type StepUpOutcome,
  type TotpDisableOutcome,
} from './mfa.js';
import { stubAccessToken } from './testing-fetch.js';

const ACCESS_1 = stubAccessToken('user-1', 'access-1');
const ACCESS_2 = stubAccessToken('user-1', 'access-2');

/** What any of the three code-verifying MFA calls resolves to. */
type MfaOutcome = StepUpOutcome | TotpDisableOutcome | RecoveryCodesOutcome;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** The envelope `webbpulse.http.error_body` renders on every refusal. */
function envelope(
  status: number,
  code: string | undefined,
  message = 'That code is not valid.',
  details?: Record<string, unknown>
): Response {
  return jsonResponse(
    {
      success: false,
      status,
      message,
      request_id: 'req_test',
      ...(code === undefined ? {} : { error_code: code }),
      ...(details === undefined ? {} : { details }),
    },
    status
  );
}

/**
 * The 429 a second-factor lockout answers with: the hint in `Retry-After` and
 * none in the body.
 */
function lockout(retryAfter: string): Response {
  return new Response(
    JSON.stringify({
      success: false,
      status: 429,
      message: 'Too many failed attempts.',
      request_id: 'req_test',
      error_code: 'TOO_MANY_ATTEMPTS',
    }),
    {
      status: 429,
      headers: {
        'content-type': 'application/json',
        'retry-after': retryAfter,
      },
    }
  );
}

/** A fetch stub routed by URL suffix, longest match first. */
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

function authWith(fetchMock: Mock): AuthClient {
  return createAuthClient({
    baseUrl: 'https://api.example.test',
    disableProactiveRefresh: true,
    clientOptions: { fetch: fetchMock, retries: 0 },
  });
}

/** The request a route was called with. */
function callTo(fetchMock: Mock, suffix: string): RequestInit {
  const call = fetchMock.mock.calls.find((c) => String(c[0]).includes(suffix));
  if (call === undefined) {
    throw new Error(`${suffix} was never called`);
  }
  return call[1] as RequestInit;
}

function bodyOf(fetchMock: Mock, suffix: string): Record<string, unknown> {
  return JSON.parse(callTo(fetchMock, suffix).body as string) as Record<
    string,
    unknown
  >;
}

function headerOf(
  fetchMock: Mock,
  suffix: string,
  name: string
): string | null {
  const headers = new Headers(callTo(fetchMock, suffix).headers);
  return headers.get(name);
}

/** The token bodies the identity service writes, transcribed from its own tests. */
const LOGIN_TOKENS = {
  access_token: ACCESS_1,
  token_type: 'Bearer',
  expires_in: 600,
};

/** The exact enrolment body of `POST /api/auth/totp/enrol`. */
const ENROLMENT = {
  secret: 'JBSWY3DPEHPK3PXP',
  provisioning_uri:
    'otpauth://totp/WebbPulse:user@example.test?secret=JBSWY3DPEHPK3PXP&issuer=WebbPulse',
};

/** Ten codes, hyphen grouped, as `_generate_recovery_code` produces them. */
const RECOVERY_CODES = [
  'ABCDE-FGHIJ-KLMNO-PQRST',
  'BCDEF-GHIJK-LMNOP-QRSTU',
  'CDEFG-HIJKL-MNOPQ-RSTUV',
  'DEFGH-IJKLM-NOPQR-STUVW',
  'EFGHI-JKLMN-OPQRS-TUVWX',
  'FGHIJ-KLMNO-PQRST-UVWXY',
  'GHIJK-LMNOP-QRSTU-VWXYZ',
  'HIJKL-MNOPQ-RSTUV-WXYZ2',
  'IJKLM-NOPQR-STUVW-XYZ23',
  'JKLMN-OPQRS-TUVWX-YZ234',
];

/** Signs a client in so the authorized MFA routes have a bearer token. */
async function signedIn(
  routes: Parameters<typeof routedFetch>[0]
): Promise<{ auth: AuthClient; fetchMock: Mock }> {
  const fetchMock = routedFetch({
    '/api/auth/login': () => jsonResponse(LOGIN_TOKENS),
    ...routes,
  });
  const auth = authWith(fetchMock);
  await auth.login({ email: 'user@example.test', password: 'pw' });
  return { auth, fetchMock };
}

describe('the login challenge', () => {
  /**
   * The first leg answers 200 with a challenge rather than 401, because the
   * password was correct and nothing was refused. Reading it as a failure would
   * leave every MFA user unable to sign in.
   */
  it('is a successful outcome, not a rejection', async () => {
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        jsonResponse({
          mfa_required: true,
          mfa_ticket: 'ticket-1',
          factors: ['totp'],
        }),
    });
    const auth = authWith(fetchMock);

    const outcome = await auth.login({
      email: 'user@example.test',
      password: 'pw',
    });

    expect(outcome.mfaRequired).toBe(true);
    if (!outcome.mfaRequired) {
      throw new Error('expected a challenge');
    }
    expect(outcome.ticket).toBe('ticket-1');
    expect(outcome.factors).toEqual([TOTP_FACTOR]);
    expect(auth.getAccessToken()).toBeNull();
    expect(auth.getState().pendingMfa).toEqual({
      ticket: 'ticket-1',
      factors: ['totp'],
    });
  });

  it('names the factor the backend names', () => {
    expect(TOTP_FACTOR).toBe('totp');
    expect(PASSKEY_FACTOR).toBe('passkey');
  });

  it('is completed with the field name the route reads', async () => {
    const fetchMock = routedFetch({
      '/api/auth/login/totp': () => jsonResponse(LOGIN_TOKENS),
    });
    const auth = authWith(fetchMock);

    await auth.completeTotp({ ticket: 'ticket-1', code: '123456' });

    expect(bodyOf(fetchMock, '/api/auth/login/totp')).toEqual({
      mfa_ticket: 'ticket-1',
      code: '123456',
    });
    expect(auth.getAccessToken()).toBe(ACCESS_1);
  });
});

describe('enrolTotp', () => {
  it('returns the seed and the provisioning URI', async () => {
    const { auth, fetchMock } = await signedIn({
      '/api/auth/totp/enrol': () => jsonResponse(ENROLMENT),
    });

    const outcome = await auth.enrolTotp();

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) {
      throw new Error('expected an enrolment');
    }
    expect(outcome.secret).toBe('JBSWY3DPEHPK3PXP');
    expect(outcome.provisioningUri).toBe(ENROLMENT.provisioning_uri);
    expect(outcome.provisioningUri.startsWith('otpauth://totp/')).toBe(true);
    expect(headerOf(fetchMock, '/api/auth/totp/enrol', 'authorization')).toBe(
      `Bearer ${ACCESS_1}`
    );
  });

  it('does not retry, because a second call throws away the first seed', async () => {
    const { auth, fetchMock } = await signedIn({
      '/api/auth/totp/enrol': () => jsonResponse(ENROLMENT),
    });

    await auth.enrolTotp();

    const enrolCalls = fetchMock.mock.calls.filter((c) =>
      String(c[0]).includes('/api/auth/totp/enrol')
    );
    expect(enrolCalls).toHaveLength(1);
  });

  it('reports an active factor as already-enabled rather than throwing', async () => {
    const { auth } = await signedIn({
      '/api/auth/totp/enrol': () =>
        envelope(
          409,
          'TOTP_ALREADY_ENABLED',
          'TOTP is already enabled for this account.'
        ),
    });

    const outcome = await auth.enrolTotp();

    expect(outcome).toEqual({
      ok: false,
      reason: 'already-enabled',
      code: 'TOTP_ALREADY_ENABLED',
      message: 'TOTP is already enabled for this account.',
    });
  });

  it('reports the ten per hour enrolment limit', async () => {
    const { auth } = await signedIn({
      '/api/auth/totp/enrol': () =>
        envelope(429, undefined, 'Too many requests.', { retry_after: 300 }),
    });

    const outcome = await auth.enrolTotp();

    expect(outcome.ok).toBe(false);
    if (outcome.ok || outcome.reason !== 'rate-limited') {
      throw new Error('expected a rate limit');
    }
    expect(outcome.retryAfter).toBe(300);
  });

  it('leaves the session state alone on a refusal', async () => {
    const { auth } = await signedIn({
      '/api/auth/totp/enrol': () => envelope(409, 'TOTP_ALREADY_ENABLED'),
    });

    await auth.enrolTotp();

    expect(auth.getState().status).toBe('authenticated');
    expect(auth.getState().error).toBeNull();
    expect(auth.getAccessToken()).toBe(ACCESS_1);
  });

  it('resolves a 500 to request-failed carrying the error, rather than throwing', async () => {
    const { auth } = await signedIn({
      '/api/auth/totp/enrol': () => envelope(500, undefined, 'Boom.'),
    });

    const outcome = await auth.enrolTotp();

    expect(outcome).toMatchObject({
      ok: false,
      reason: 'request-failed',
      code: undefined,
      message: 'Boom.',
    });
    if (outcome.ok || outcome.reason !== 'request-failed') {
      throw new Error('expected a request failure');
    }
    expect(outcome.error).toBeInstanceOf(ApiError);
    expect(auth.getState().status).toBe('authenticated');
    expect(auth.getState().error).toBeNull();
  });

  it('resolves a network failure to request-failed with the error message', async () => {
    const { auth } = await signedIn({
      '/api/auth/totp/enrol': () => new TypeError('Failed to fetch'),
    });

    const outcome = await auth.enrolTotp();

    expect(outcome.ok).toBe(false);
    if (outcome.ok || outcome.reason !== 'request-failed') {
      throw new Error('expected a request failure');
    }
    expect(outcome.error).toBeInstanceOf(Error);
    expect(outcome.message).not.toBe('');
  });

  it('still throws a step-up challenge, which useStepUp catches to prompt', async () => {
    const { auth } = await signedIn({
      '/api/auth/totp/enrol': () =>
        envelope(401, 'STEP_UP_REQUIRED', 'Confirm it is you.', {
          max_age: 600,
        }),
    });

    await expect(auth.enrolTotp()).rejects.toThrow();
  });

  it('rethrows a 401, because that is the session ending and not a bad code', async () => {
    const { auth } = await signedIn({
      '/api/auth/totp/enrol': () =>
        envelope(401, 'NOT_AUTHENTICATED', 'Sign in first.'),
      '/api/auth/refresh': () => envelope(401, 'SESSION_REVOKED'),
    });

    await expect(auth.enrolTotp()).rejects.toThrow();
  });
});

describe('activateTotp', () => {
  it('sends the code and returns the recovery codes', async () => {
    const { auth, fetchMock } = await signedIn({
      '/api/auth/totp/activate': () =>
        jsonResponse({ activated: true, recovery_codes: RECOVERY_CODES }),
    });

    const outcome = await auth.activateTotp({ code: '123456' });

    expect(bodyOf(fetchMock, '/api/auth/totp/activate')).toEqual({
      code: '123456',
    });
    expect(outcome).toEqual({ ok: true, recoveryCodes: RECOVERY_CODES });
  });

  it('returns the ten codes the server issues', async () => {
    const { auth } = await signedIn({
      '/api/auth/totp/activate': () =>
        jsonResponse({ activated: true, recovery_codes: RECOVERY_CODES }),
    });

    const outcome = await auth.activateTotp({ code: '123456' });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) {
      throw new Error('expected an activation');
    }
    expect(outcome.recoveryCodes).toHaveLength(10);
  });

  it('reports a wrong code as one refusal, whatever was wrong with it', async () => {
    const { auth } = await signedIn({
      '/api/auth/totp/activate': () =>
        envelope(401, 'INVALID_MFA_CODE', 'That code is not valid.'),
    });

    const outcome = await auth.activateTotp({ code: '000000' });

    expect(outcome).toEqual({
      ok: false,
      reason: 'invalid-code',
      code: 'INVALID_MFA_CODE',
      message: 'That code is not valid.',
    });
  });

  it('reports a stale form as no-pending-enrolment', async () => {
    const { auth } = await signedIn({
      '/api/auth/totp/activate': () =>
        envelope(
          409,
          'NO_PENDING_ENROLMENT',
          'There is no pending TOTP enrolment for this account.'
        ),
    });

    const outcome = await auth.activateTotp({ code: '123456' });

    expect(outcome.ok).toBe(false);
    if (outcome.ok) {
      throw new Error('expected a refusal');
    }
    expect(outcome.reason).toBe('no-pending-enrolment');
  });

  it('reports the ten per fifteen minutes verify limit', async () => {
    const { auth } = await signedIn({
      '/api/auth/totp/activate': () => envelope(429, undefined),
    });

    const outcome = await auth.activateTotp({ code: '123456' });

    expect(outcome.ok).toBe(false);
    if (outcome.ok || outcome.reason !== 'rate-limited') {
      throw new Error('expected a rate limit');
    }
    expect(outcome.retryAfter).toBeUndefined();
  });
});

describe('disableTotp', () => {
  it('sends the code the route needs before it removes the factor', async () => {
    const { auth, fetchMock } = await signedIn({
      '/api/auth/totp/disable': () => jsonResponse({ disabled: true }),
    });

    const outcome = await auth.disableTotp({ code: '123456' });

    expect(bodyOf(fetchMock, '/api/auth/totp/disable')).toEqual({
      code: '123456',
    });
    expect(outcome).toEqual({ ok: true });
    expect(headerOf(fetchMock, '/api/auth/totp/disable', 'authorization')).toBe(
      `Bearer ${ACCESS_1}`
    );
  });

  it('sends a recovery code the same way it sends a TOTP code', async () => {
    const { auth, fetchMock } = await signedIn({
      '/api/auth/totp/disable': () => jsonResponse({ disabled: true }),
    });

    await auth.disableTotp({ code: 'ABCDE-FGHIJ-KLMNO-PQRST' });

    expect(bodyOf(fetchMock, '/api/auth/totp/disable')).toEqual({
      code: 'ABCDE-FGHIJ-KLMNO-PQRST',
    });
  });

  it('refuses to disable on a bad code rather than throwing', async () => {
    const { auth } = await signedIn({
      '/api/auth/totp/disable': () =>
        envelope(401, 'INVALID_MFA_CODE', 'That code is not valid.'),
    });

    const outcome = await auth.disableTotp({ code: '000000' });

    expect(outcome).toEqual({
      ok: false,
      reason: 'invalid-code',
      code: 'INVALID_MFA_CODE',
      message: 'That code is not valid.',
    });
  });
});

describe('regenerateRecoveryCodes', () => {
  it('returns the fresh set, which replaced the old one', async () => {
    const { auth, fetchMock } = await signedIn({
      '/api/auth/recovery-codes': () =>
        jsonResponse({ recovery_codes: RECOVERY_CODES }),
    });

    const outcome = await auth.regenerateRecoveryCodes({ code: '123456' });

    expect(outcome).toEqual({ ok: true, recoveryCodes: RECOVERY_CODES });
    expect(bodyOf(fetchMock, '/api/auth/recovery-codes')).toEqual({
      code: '123456',
    });
  });

  it('models INVALID_MFA_CODE, because this route verifies a code too', async () => {
    const { auth } = await signedIn({
      '/api/auth/recovery-codes': () =>
        envelope(401, 'INVALID_MFA_CODE', 'That code is not valid.'),
    });

    const outcome = await auth.regenerateRecoveryCodes({ code: '000000' });

    expect(outcome).toEqual({
      ok: false,
      reason: 'invalid-code',
      code: 'INVALID_MFA_CODE',
      message: 'That code is not valid.',
    });
  });

  it('reports the verify limit rather than throwing', async () => {
    const { auth } = await signedIn({
      '/api/auth/recovery-codes': () => envelope(429, undefined),
    });

    const outcome = await auth.regenerateRecoveryCodes({ code: '123456' });

    expect(outcome.ok).toBe(false);
    if (outcome.ok) {
      throw new Error('expected a refusal');
    }
    expect(outcome.reason).toBe('rate-limited');
  });
});

describe('stepUp', () => {
  it('adopts the fresher access token into the in-memory store', async () => {
    const { auth, fetchMock } = await signedIn({
      '/api/auth/step-up': () =>
        jsonResponse({
          access_token: ACCESS_2,
          token_type: 'Bearer',
          expires_in: 600,
        }),
    });

    const outcome = await auth.stepUp({ code: '123456' });

    expect(outcome).toEqual({ ok: true, expiresIn: 600 });
    expect(auth.getAccessToken()).toBe(ACCESS_2);
    expect(bodyOf(fetchMock, '/api/auth/step-up')).toEqual({ code: '123456' });
    expect(auth.getState().status).toBe('authenticated');
  });

  it('carries the current bearer token, since it acts inside a session', async () => {
    const { auth, fetchMock } = await signedIn({
      '/api/auth/step-up': () =>
        jsonResponse({ access_token: ACCESS_2, expires_in: 600 }),
    });

    await auth.stepUp({ code: '123456' });

    expect(headerOf(fetchMock, '/api/auth/step-up', 'authorization')).toBe(
      `Bearer ${ACCESS_1}`
    );
  });

  it('accepts a recovery code, because the server tells them apart by shape', async () => {
    const { auth, fetchMock } = await signedIn({
      '/api/auth/step-up': () =>
        jsonResponse({ access_token: ACCESS_2, expires_in: 600 }),
    });

    await auth.stepUp({ code: 'ABCDE-FGHIJ-KLMNO-PQRST' });

    expect(bodyOf(fetchMock, '/api/auth/step-up')).toEqual({
      code: 'ABCDE-FGHIJ-KLMNO-PQRST',
    });
  });

  it('keeps the old token on a wrong code', async () => {
    const { auth } = await signedIn({
      '/api/auth/step-up': () =>
        envelope(401, 'INVALID_MFA_CODE', 'That code is not valid.'),
    });

    const outcome = await auth.stepUp({ code: '000000' });

    expect(outcome).toEqual({
      ok: false,
      reason: 'invalid-code',
      code: 'INVALID_MFA_CODE',
      message: 'That code is not valid.',
    });
    expect(auth.getAccessToken()).toBe(ACCESS_1);
    expect(auth.getState().status).toBe('authenticated');
  });

  it('rejects a response with no token rather than reporting success', async () => {
    const { auth } = await signedIn({
      '/api/auth/step-up': () => jsonResponse({ token_type: 'Bearer' }),
    });

    await expect(auth.stepUp({ code: '123456' })).rejects.toThrow(
      /no access token/
    );
  });

  it('reports MFA_NOT_CONFIGURED as unavailable rather than as a bad code', async () => {
    const { auth } = await signedIn({
      '/api/auth/step-up': () =>
        envelope(
          503,
          'MFA_NOT_CONFIGURED',
          'Multi-factor authentication is not available.'
        ),
    });

    const outcome = await auth.stepUp({ code: '123456' });

    expect(outcome.ok).toBe(false);
    if (outcome.ok) {
      throw new Error('expected a refusal');
    }
    expect(outcome.reason).toBe('unavailable');
  });
});

/** An unsigned JWT carrying `claims`; the client only reads the payload. */
function fakeJwt(claims: Record<string, unknown>): string {
  const encode = (value: unknown): string =>
    btoa(JSON.stringify(value))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode(claims)}.sig`;
}

describe('a second-factor lockout', () => {
  const calls: Record<string, (auth: AuthClient) => Promise<MfaOutcome>> = {
    '/api/auth/step-up': (auth) => auth.stepUp({ code: '123456' }),
    '/api/auth/totp/disable': (auth) => auth.disableTotp({ code: '123456' }),
    '/api/auth/recovery-codes': (auth) =>
      auth.regenerateRecoveryCodes({ code: '123456' }),
  };

  it.each(Object.keys(calls))(
    'reads the wait off Retry-After on %s',
    async (path) => {
      const { auth } = await signedIn({ [path]: () => lockout('240') });
      const call = calls[path];
      if (call === undefined) {
        throw new Error(`no call for ${path}`);
      }

      const outcome = await call(auth);

      if (outcome.ok || outcome.reason !== 'rate-limited') {
        throw new Error('expected a rate limit');
      }
      expect(outcome.retryAfter).toBe(240);
      expect(outcome.code).toBe('TOO_MANY_ATTEMPTS');
    }
  );
});

describe('stepUp with a password', () => {
  it('sends the password and adopts the fresher token', async () => {
    const { auth, fetchMock } = await signedIn({
      '/api/auth/step-up': () =>
        jsonResponse({ access_token: ACCESS_2, expires_in: 600 }),
    });

    const outcome = await auth.stepUp({ password: 'hunter2' });

    expect(outcome).toEqual({ ok: true, expiresIn: 600 });
    expect(auth.getAccessToken()).toBe(ACCESS_2);
    expect(bodyOf(fetchMock, '/api/auth/step-up')).toEqual({
      password: 'hunter2',
    });
    expect(headerOf(fetchMock, '/api/auth/step-up', 'authorization')).toBe(
      `Bearer ${ACCESS_1}`
    );
  });

  it('reports a wrong password without ending the session', async () => {
    const { auth } = await signedIn({
      '/api/auth/step-up': () =>
        envelope(401, 'INVALID_CREDENTIALS', 'Incorrect password.'),
    });

    const outcome = await auth.stepUp({ password: 'nope' });

    expect(outcome).toEqual({
      ok: false,
      reason: 'invalid-password',
      code: 'INVALID_CREDENTIALS',
      message: 'Incorrect password.',
    });
    expect(auth.getAccessToken()).toBe(ACCESS_1);
    expect(auth.getState().status).toBe('authenticated');
  });

  it('reports the lockout as rate limited with its retry hint', async () => {
    const { auth } = await signedIn({
      '/api/auth/step-up': () =>
        envelope(429, 'TOO_MANY_ATTEMPTS', 'Too many attempts.', {
          retry_after: 120,
        }),
    });

    const outcome = await auth.stepUp({ password: 'nope' });

    if (outcome.ok || outcome.reason !== 'rate-limited') {
      throw new Error('expected a rate limit');
    }
    expect(outcome.retryAfter).toBe(120);
    expect(outcome.code).toBe('TOO_MANY_ATTEMPTS');
    expect(auth.getState().status).toBe('authenticated');
  });

  it('rethrows a failure it cannot classify', async () => {
    const { auth } = await signedIn({
      '/api/auth/step-up': () => envelope(500, 'INTERNAL_ERROR', 'Boom.'),
    });

    await expect(auth.stepUp({ password: 'pw' })).rejects.toThrow();
    expect(auth.getState().status).toBe('authenticated');
  });
});

describe('a 401 from the step-up route', () => {
  /**
   * The person is signed in while they step up, so a typo must read as a
   * refusal. A refresh or an onUnauthorized here would sign them out.
   */
  async function steppingUpWith(stepUpResponse: () => Response): Promise<{
    auth: AuthClient;
    fetchMock: Mock;
    onUnauthorized: Mock;
    refresh: Mock;
  }> {
    const fetchMock = routedFetch({
      '/api/auth/login': () => jsonResponse(LOGIN_TOKENS),
      '/api/auth/refresh': () => jsonResponse(LOGIN_TOKENS),
      '/api/auth/step-up': stepUpResponse,
    });
    const onUnauthorized = vi.fn();
    const refresh = vi.fn(() => Promise.resolve(ACCESS_1));
    let token: string | null = null;
    const client = createApiClient({
      baseUrl: 'https://api.example.test',
      fetch: fetchMock,
      retries: 0,
      onUnauthorized,
      auth: { getAccessToken: () => token, refresh },
    });
    const auth = createAuthClient({
      client,
      disableProactiveRefresh: true,
    });
    await auth.login({ email: 'user@example.test', password: 'pw' });
    token = auth.getAccessToken();
    return { auth, fetchMock, onUnauthorized, refresh };
  }

  it('is a refusal for a wrong password: no onUnauthorized, no refresh, no replay', async () => {
    const { auth, fetchMock, onUnauthorized, refresh } = await steppingUpWith(
      () => envelope(401, 'INVALID_CREDENTIALS', 'Incorrect password.')
    );

    const outcome = await auth.stepUp({ password: 'typo' });

    expect(outcome.ok).toBe(false);
    expect(onUnauthorized).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    expect(
      fetchMock.mock.calls.filter((c) =>
        String(c[0]).includes('/api/auth/step-up')
      )
    ).toHaveLength(1);
    expect(
      fetchMock.mock.calls.some((c) =>
        String(c[0]).includes('/api/auth/refresh')
      )
    ).toBe(false);
    expect(auth.getState().status).toBe('authenticated');
    expect(auth.getAccessToken()).toBe(ACCESS_1);
  });

  it('is a refusal for a wrong code as well', async () => {
    const { auth, onUnauthorized, refresh } = await steppingUpWith(() =>
      envelope(401, 'INVALID_MFA_CODE')
    );

    const outcome = await auth.stepUp({ code: '000000' });

    expect(outcome.ok).toBe(false);
    expect(onUnauthorized).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    expect(auth.getState().status).toBe('authenticated');
  });
});

describe('authTime and isRecentlyAuthenticated', () => {
  it('are null and false with no token', () => {
    const auth = authWith(routedFetch({}));

    expect(auth.authTime()).toBeNull();
    expect(auth.isRecentlyAuthenticated(300)).toBe(false);
  });

  it('are null and false for a token with no auth_time claim', async () => {
    const { auth } = await signedIn({});

    expect(auth.authTime()).toBeNull();
    expect(auth.isRecentlyAuthenticated(300)).toBe(false);
  });

  it('read auth_time from the held token and compare it with now', async () => {
    const fetchMock = routedFetch({
      '/api/auth/login': () =>
        jsonResponse({
          ...LOGIN_TOKENS,
          access_token: fakeJwt({ sub: 'u_1', auth_time: 1_000 }),
        }),
    });
    const auth = authWith(fetchMock);
    await auth.login({ email: 'user@example.test', password: 'pw' });

    expect(auth.authTime()).toBe(1_000);
    expect(auth.isRecentlyAuthenticated(300, 1_200_000)).toBe(true);
    expect(auth.isRecentlyAuthenticated(300, 1_300_000)).toBe(true);
    expect(auth.isRecentlyAuthenticated(300, 1_300_001)).toBe(false);
  });

  it('move forward once a step-up adopts a fresher token', async () => {
    const { auth } = await signedIn({
      '/api/auth/login': () =>
        jsonResponse({
          ...LOGIN_TOKENS,
          access_token: fakeJwt({ sub: 'u_1', auth_time: 1_000 }),
        }),
      '/api/auth/step-up': () =>
        jsonResponse({
          access_token: fakeJwt({ sub: 'u_1', auth_time: 5_000 }),
          expires_in: 600,
        }),
    });

    expect(auth.isRecentlyAuthenticated(300, 5_100_000)).toBe(false);

    await auth.stepUp({ password: 'pw' });

    expect(auth.authTime()).toBe(5_000);
    expect(auth.isRecentlyAuthenticated(300, 5_100_000)).toBe(true);
  });

  it('ignore a token without an auth_time', async () => {
    const { auth } = await signedIn({
      '/api/auth/login': () =>
        jsonResponse({ ...LOGIN_TOKENS, access_token: ACCESS_2 }),
    });

    expect(auth.authTime()).toBeNull();
  });
});

describe('paths', () => {
  it('default to the issuer path the standard fixes', async () => {
    const { auth, fetchMock } = await signedIn({
      '/api/auth/totp/enrol': () => jsonResponse(ENROLMENT),
      '/api/auth/totp/activate': () =>
        jsonResponse({ activated: true, recovery_codes: RECOVERY_CODES }),
      '/api/auth/totp/disable': () => jsonResponse({ disabled: true }),
      '/api/auth/recovery-codes': () =>
        jsonResponse({ recovery_codes: RECOVERY_CODES }),
      '/api/auth/step-up': () =>
        jsonResponse({ access_token: ACCESS_2, expires_in: 600 }),
    });

    await auth.enrolTotp();
    await auth.activateTotp({ code: '123456' });
    await auth.disableTotp({ code: '123456' });
    await auth.regenerateRecoveryCodes({ code: '123456' });
    await auth.stepUp({ code: '123456' });

    const called = fetchMock.mock.calls.map(
      (c) => new URL(String(c[0])).pathname
    );
    expect(called).toContain('/api/auth/totp/enrol');
    expect(called).toContain('/api/auth/totp/activate');
    expect(called).toContain('/api/auth/totp/disable');
    expect(called).toContain('/api/auth/recovery-codes');
    expect(called).toContain('/api/auth/step-up');
  });

  it('are overridable for an issuer mounted somewhere else', async () => {
    const fetchMock = routedFetch({
      '/totp/enrol': () => jsonResponse(ENROLMENT),
    });
    const auth = createAuthClient({
      baseUrl: 'https://api.example.test',
      disableProactiveRefresh: true,
      paths: { totpEnrol: '/totp/enrol' },
      clientOptions: { fetch: fetchMock, retries: 0 },
    });

    await auth.enrolTotp();

    expect(new URL(String(fetchMock.mock.calls[0]?.[0])).pathname).toBe(
      '/totp/enrol'
    );
  });
});

describe('classifyMfaError', () => {
  it('returns null for anything that is not an ApiError', () => {
    expect(
      classifyMfaError(new Error('offline'), new Set(['invalid-code'] as const))
    ).toBeNull();
  });

  it('leaves a code the calling route does not model to request-failed', async () => {
    const { auth } = await signedIn({
      '/api/auth/totp/enrol': () => envelope(409, 'NO_PENDING_ENROLMENT'),
    });

    expect(await auth.enrolTotp()).toMatchObject({
      ok: false,
      reason: 'request-failed',
      code: 'NO_PENDING_ENROLMENT',
    });
  });
});

describe('a request failure on the TOTP management routes', () => {
  it.each([
    ['activateTotp', '/api/auth/totp/activate'],
    ['disableTotp', '/api/auth/totp/disable'],
    ['regenerateRecoveryCodes', '/api/auth/recovery-codes'],
  ] as const)('%s resolves a 503 to request-failed', async (method, path) => {
    const { auth } = await signedIn({
      [path]: () => envelope(503, undefined, 'Service unavailable.'),
    });

    const outcome = await auth[method]({ code: '123456' });

    expect(outcome).toMatchObject({
      ok: false,
      reason: 'request-failed',
      message: 'Service unavailable.',
    });
  });

  it('narrows on reason without an assertion', async () => {
    const { auth } = await signedIn({
      '/api/auth/totp/disable': () => new TypeError('Failed to fetch'),
    });

    const outcome = await auth.disableTotp({ code: '123456' });

    if (outcome.ok) {
      throw new Error('expected a failure');
    }
    if (outcome.reason === 'request-failed') {
      const failed: MfaRequestFailed = outcome;
      expect(failed.error).toBeInstanceOf(Error);
      return;
    }
    throw new Error(`expected request-failed, got ${outcome.reason}`);
  });
});

describe('classifyMfaRequestFailure', () => {
  it('wraps a thrown value that is not an Error', () => {
    const failed = classifyMfaRequestFailure('boom');

    expect(failed?.reason).toBe('request-failed');
    expect(failed?.error).toBeInstanceOf(Error);
    expect(failed?.error.message).toBe('boom');
    expect(failed?.message).toBe(
      'That request could not be completed. Try again.'
    );
  });

  it('shows a user-facing sentence, not the URL, when the network fails', () => {
    const error = new ApiNetworkError({
      url: 'https://api.example.test/api/auth/totp/enrol',
      method: 'POST',
      cause: new TypeError('Failed to fetch'),
    });

    const failed = classifyMfaRequestFailure(error);

    expect(failed?.reason).toBe('request-failed');
    expect(failed?.error).toBe(error);
    expect(failed?.message).toBe(
      'Could not reach the server. Check your connection and try again.'
    );
    expect(failed?.message).not.toContain('api.example.test');
  });

  it('shows a user-facing sentence, not the URL, when the call times out', () => {
    const error = new ApiTimeoutError({
      url: 'https://api.example.test/api/auth/totp/activate',
      method: 'POST',
      timeoutMs: 10000,
    });

    const failed = classifyMfaRequestFailure(error);

    expect(failed?.reason).toBe('request-failed');
    expect(failed?.error).toBe(error);
    expect(failed?.message).toBe(
      'Could not reach the server. Check your connection and try again.'
    );
    expect(failed?.message).not.toContain('api.example.test');
  });

  it('leaves a 401 to throw', () => {
    const error = new ApiError({
      status: 401,
      statusText: 'Unauthorized',
      body: undefined,
      url: 'https://api.example.test/api/auth/totp/enrol',
      method: 'POST',
    });

    expect(classifyMfaRequestFailure(error)).toBeNull();
  });
});
