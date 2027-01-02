import { describe, expect, it, vi, type Mock } from 'vitest';

import { createAuthClient, type AuthClient } from './auth-client.js';
import {
  EXTENSION_HANDOFF_PAGE_PATH,
  extensionHandoffLaunchUrl,
  handoffCallbackUrl,
  isExtensionIdAllowed,
  isHandoffTargetAllowed,
  normaliseExtensionAllowlist,
  readExtensionHandoffCallback,
  readExtensionHandoffRequest,
  readExtensionHandoffTarget,
  type ChromeExtensionHandoffTarget,
} from './extension-handoff.js';
import { stubAccessToken } from './testing-fetch.js';

const WEB_TOKEN = stubAccessToken('user-1', 'web-token');
const EXTENSION_TOKEN = stubAccessToken('user-1', 'extension-token');

/**
 * Narrows a test user.
 *
 * @param value - The untyped user.
 * @returns The user.
 * @throws Error when the value is not a user.
 */
function parseUser(value: unknown): { id: string } {
  if (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    typeof value.id === 'string'
  ) {
    return { id: value.id };
  }
  throw new Error('not a user');
}

const EXTENSION_ID = 'abcdefghijklmnopabcdefghijklmnop';
const OTHER_ID = 'ponmlkjihgfedcbaponmlkjihgfedcba';
const ALLOWED = [EXTENSION_ID] as const;
const EXTENSION_URI = `chrome-extension://${EXTENSION_ID}/auth-callback.html`;
const CHROMIUMAPP_URI = `https://${EXTENSION_ID}.chromiumapp.org/`;
const ORIGIN = 'https://app.example.test';
const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
const VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const STATE = 'a1b2c3d4e5f6';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function envelope(status: number, code: string | undefined): Response {
  return jsonResponse(
    {
      success: false,
      status,
      message: 'Denied.',
      request_id: 'req_test',
      ...(code === undefined ? {} : { error_code: code }),
    },
    status
  );
}

function routedFetch(routes: { [pathSuffix: string]: () => Response }): Mock {
  return vi.fn((url: string | URL) => {
    const href = typeof url === 'string' ? url : url.href;
    const key = Object.keys(routes)
      .sort((a, b) => b.length - a.length)
      .find((suffix) => href.endsWith(suffix));
    const handler = key === undefined ? undefined : routes[key];
    if (handler === undefined) {
      return Promise.reject(new Error(`No route stubbed for ${href}`));
    }
    return Promise.resolve(handler());
  });
}

function authWith(
  fetchMock: Mock,
  ids: readonly string[] = ALLOWED
): AuthClient<{ id: string }> {
  return createAuthClient<{ id: string }>({
    parseUser,
    baseUrl: 'https://api.example.test',
    disableProactiveRefresh: true,
    extensionHandoffIds: ids,
    clientOptions: { fetch: fetchMock, retries: 0 },
  });
}

function callTo(fetchMock: Mock, suffix: string): RequestInit {
  const call = fetchMock.mock.calls.find((c) => String(c[0]).endsWith(suffix));
  return (call?.[1] ?? {}) as RequestInit;
}

function bodyOf(fetchMock: Mock, suffix: string): Record<string, unknown> {
  return JSON.parse(callTo(fetchMock, suffix).body as string) as Record<
    string,
    unknown
  >;
}

function requestedPaths(fetchMock: Mock): string[] {
  return fetchMock.mock.calls.map((c) => new URL(String(c[0])).pathname);
}

const loginRoute = {
  '/api/auth/login': () =>
    jsonResponse({ access_token: WEB_TOKEN, user: { id: 'u1' } }),
};

async function signedIn(fetchMock: Mock): Promise<AuthClient<{ id: string }>> {
  const auth = authWith(fetchMock);
  await auth.login({ email: 'person@example.test', password: 'pw' });
  return auth;
}

describe('extension id allowlist', () => {
  it('normalises ids and tolerates the chrome-extension prefix', () => {
    expect(
      normaliseExtensionAllowlist([
        ` chrome-extension://${EXTENSION_ID.toUpperCase()}/ `,
        EXTENSION_ID,
      ])
    ).toEqual([EXTENSION_ID]);
  });

  it('throws on an entry that is not a Chrome extension id', () => {
    expect(() => normaliseExtensionAllowlist(['short'])).toThrow();
    expect(() => normaliseExtensionAllowlist(['z'.repeat(32)])).toThrow();
    expect(() => normaliseExtensionAllowlist([''])).toThrow();
  });

  it('makes createAuthClient throw on a malformed id', () => {
    expect(() =>
      createAuthClient({
        baseUrl: 'https://api.example.test',
        extensionHandoffIds: ['example.com'],
      })
    ).toThrow();
  });

  it('allows only listed ids, and nothing with an empty list', () => {
    expect(isExtensionIdAllowed(EXTENSION_ID, ALLOWED)).toBe(true);
    expect(isExtensionIdAllowed(OTHER_ID, ALLOWED)).toBe(false);
    expect(isExtensionIdAllowed(EXTENSION_ID, [])).toBe(false);
  });
});

describe('readExtensionHandoffTarget', () => {
  it('accepts a chrome-extension redirect URI for an allowed id', () => {
    expect(readExtensionHandoffTarget(EXTENSION_URI, ALLOWED)).toEqual({
      kind: 'chrome-extension',
      extensionId: EXTENSION_ID,
      redirectUri: EXTENSION_URI,
    });
  });

  it('accepts the chromiumapp.org form launchWebAuthFlow uses', () => {
    expect(readExtensionHandoffTarget(CHROMIUMAPP_URI, ALLOWED)).toEqual({
      kind: 'chrome-extension',
      extensionId: EXTENSION_ID,
      redirectUri: CHROMIUMAPP_URI,
    });
  });

  it.each([
    ['an unknown id', `chrome-extension://${OTHER_ID}/cb.html`],
    ['an empty host', 'chrome-extension:///cb.html'],
    ['no host at all', `chrome-extension:${EXTENSION_ID}`],
    ['a malformed id', 'chrome-extension://not-an-extension/cb.html'],
    ['an upper case id', `chrome-extension://${EXTENSION_ID.toUpperCase()}/`],
    ['another scheme', `moz-extension://${EXTENSION_ID}/cb.html`],
    ['plain https', 'https://example.com/'],
    ['http on chromiumapp', `http://${EXTENSION_ID}.chromiumapp.org/`],
    ['a lookalike host', `https://${EXTENSION_ID}.chromiumapp.org.evil.test/`],
    ['a nested subdomain', `https://x.${EXTENSION_ID}.chromiumapp.org/`],
    ['a port', `https://${EXTENSION_ID}.chromiumapp.org:8443/`],
    ['credentials', `https://user:pw@${EXTENSION_ID}.chromiumapp.org/`],
    ['a query', `${EXTENSION_URI}?next=1`],
    ['a fragment', `${EXTENSION_URI}#code=planted`],
    ['javascript', 'javascript:alert(1)'],
    ['garbage', 'not a url'],
  ])('refuses %s', (_label, uri) => {
    expect(readExtensionHandoffTarget(uri, ALLOWED)).toBeNull();
  });

  it('refuses everything when the allowlist is empty', () => {
    expect(readExtensionHandoffTarget(EXTENSION_URI, [])).toBeNull();
  });
});

describe('isHandoffTargetAllowed', () => {
  it('checks app schemes against the scheme allowlist', () => {
    expect(
      isHandoffTargetAllowed(
        { kind: 'app-scheme', scheme: 'exampleapp' },
        { schemes: ['exampleapp'] }
      )
    ).toBe(true);
    expect(
      isHandoffTargetAllowed(
        { kind: 'app-scheme', scheme: 'exampleapp' },
        { extensionIds: ALLOWED }
      )
    ).toBe(false);
  });

  it('refuses a hand-built extension target whose id and URI disagree', () => {
    const forged: ChromeExtensionHandoffTarget = {
      kind: 'chrome-extension',
      extensionId: EXTENSION_ID,
      redirectUri: `chrome-extension://${OTHER_ID}/cb.html`,
    };
    expect(
      isHandoffTargetAllowed(forged, { extensionIds: [EXTENSION_ID, OTHER_ID] })
    ).toBe(false);
  });
});

describe('handoffCallbackUrl', () => {
  const target: ChromeExtensionHandoffTarget = {
    kind: 'chrome-extension',
    extensionId: EXTENSION_ID,
    redirectUri: EXTENSION_URI,
  };

  it('puts the code and state in the fragment for an extension', () => {
    const url = handoffCallbackUrl({
      target,
      code: 'abc_DEF-123',
      state: STATE,
      allow: { extensionIds: ALLOWED },
    });
    expect(url).toBe(`${EXTENSION_URI}#code=abc_DEF-123&state=${STATE}`);
    expect(new URL(url).search).toBe('');
  });

  it('omits an empty state', () => {
    expect(
      handoffCallbackUrl({
        target,
        code: 'abc',
        allow: { extensionIds: ALLOWED },
      })
    ).toBe(`${EXTENSION_URI}#code=abc`);
  });

  it('encodes the code so it cannot break out of the fragment', () => {
    const url = handoffCallbackUrl({
      target,
      code: 'a&state=evil#x',
      allow: { extensionIds: ALLOWED },
    });
    const fragment = new URLSearchParams(new URL(url).hash.slice(1));
    expect(fragment.get('code')).toBe('a&state=evil#x');
    expect(fragment.get('state')).toBeNull();
  });

  it('keeps the query form for an app scheme', () => {
    expect(
      handoffCallbackUrl({
        target: { kind: 'app-scheme', scheme: 'exampleapp' },
        code: 'abc',
        state: STATE,
        allow: { schemes: ['exampleapp'] },
      })
    ).toBe(`exampleapp://auth/handoff?code=abc&state=${STATE}`);
  });

  it('throws for a target off the allowlist or a malformed state', () => {
    expect(() =>
      handoffCallbackUrl({ target, code: 'abc', allow: { extensionIds: [] } })
    ).toThrow();
    expect(() =>
      handoffCallbackUrl({
        target,
        code: 'abc',
        state: 'has space',
        allow: { extensionIds: ALLOWED },
      })
    ).toThrow();
  });
});

describe('extension launch URL', () => {
  it('round trips through readExtensionHandoffRequest', () => {
    const url = extensionHandoffLaunchUrl({
      origin: ORIGIN,
      challenge: CHALLENGE,
      redirectUri: CHROMIUMAPP_URI,
      state: STATE,
      allowedExtensionIds: ALLOWED,
    });
    expect(new URL(url).pathname).toBe(EXTENSION_HANDOFF_PAGE_PATH);
    expect(readExtensionHandoffRequest(url, ALLOWED)).toEqual({
      challenge: CHALLENGE,
      target: {
        kind: 'chrome-extension',
        extensionId: EXTENSION_ID,
        redirectUri: CHROMIUMAPP_URI,
      },
      state: STATE,
    });
  });

  it('refuses to build for an unknown extension or a bad challenge', () => {
    expect(() =>
      extensionHandoffLaunchUrl({
        origin: ORIGIN,
        challenge: CHALLENGE,
        redirectUri: `chrome-extension://${OTHER_ID}/cb.html`,
        allowedExtensionIds: ALLOWED,
      })
    ).toThrow();
    expect(() =>
      extensionHandoffLaunchUrl({
        origin: ORIGIN,
        challenge: 'short',
        redirectUri: EXTENSION_URI,
        allowedExtensionIds: ALLOWED,
      })
    ).toThrow();
  });

  it('reads null for a request missing the challenge or naming an unknown id', () => {
    const page = `${ORIGIN}${EXTENSION_HANDOFF_PAGE_PATH}`;
    expect(
      readExtensionHandoffRequest(
        `${page}?redirect_uri=${encodeURIComponent(EXTENSION_URI)}`,
        ALLOWED
      )
    ).toBeNull();
    expect(
      readExtensionHandoffRequest(
        `${page}?code_challenge=${CHALLENGE}&redirect_uri=${encodeURIComponent(`chrome-extension://${OTHER_ID}/`)}`,
        ALLOWED
      )
    ).toBeNull();
  });
});

describe('readExtensionHandoffCallback', () => {
  it('reads the code and state out of the fragment', () => {
    expect(
      readExtensionHandoffCallback(
        `${CHROMIUMAPP_URI}#code=abc&state=${STATE}`,
        ALLOWED
      )
    ).toEqual({
      target: {
        kind: 'chrome-extension',
        extensionId: EXTENSION_ID,
        redirectUri: CHROMIUMAPP_URI,
      },
      code: 'abc',
      state: STATE,
    });
  });

  it('reads null for an unknown id, a missing code or a code in the query', () => {
    expect(
      readExtensionHandoffCallback(
        `chrome-extension://${OTHER_ID}/cb.html#code=abc`,
        ALLOWED
      )
    ).toBeNull();
    expect(
      readExtensionHandoffCallback(`${EXTENSION_URI}#state=x`, ALLOWED)
    ).toBeNull();
    expect(
      readExtensionHandoffCallback(`${EXTENSION_URI}?code=abc`, ALLOWED)
    ).toBeNull();
  });
});

describe('AuthClient.mintExtensionHandoff', () => {
  it('posts the challenge and redirect URI with the bearer, and builds the fragment URL', async () => {
    const fetchMock = routedFetch({
      ...loginRoute,
      '/api/auth/extension/handoff': () =>
        jsonResponse({ code: 'minted', expires_in: 60 }),
    });
    const auth = await signedIn(fetchMock);

    const outcome = await auth.mintExtensionHandoff({
      codeChallenge: CHALLENGE,
      redirectUri: EXTENSION_URI,
      state: STATE,
    });

    expect(outcome).toEqual({
      ok: true,
      code: 'minted',
      expiresIn: 60,
      target: {
        kind: 'chrome-extension',
        extensionId: EXTENSION_ID,
        redirectUri: EXTENSION_URI,
      },
      callbackUrl: `${EXTENSION_URI}#code=minted&state=${STATE}`,
    });
    expect(bodyOf(fetchMock, '/api/auth/extension/handoff')).toEqual({
      code_challenge: CHALLENGE,
      code_challenge_method: 'S256',
      redirect_uri: EXTENSION_URI,
    });
    const headers = new Headers(
      callTo(fetchMock, '/api/auth/extension/handoff').headers
    );
    expect(headers.get('authorization')).toBe(`Bearer ${WEB_TOKEN}`);
  });

  it('refuses an unknown extension without a request', async () => {
    const fetchMock = routedFetch(loginRoute);
    const auth = await signedIn(fetchMock);

    const outcome = await auth.mintExtensionHandoff({
      codeChallenge: CHALLENGE,
      redirectUri: `chrome-extension://${OTHER_ID}/cb.html`,
    });

    expect(outcome).toMatchObject({ ok: false, reason: 'scheme-not-allowed' });
    expect(requestedPaths(fetchMock)).toEqual(['/api/auth/login']);
  });

  it('refuses every extension when no allowlist is configured', async () => {
    const fetchMock = routedFetch(loginRoute);
    const auth = authWith(fetchMock, []);
    await auth.login({ email: 'person@example.test', password: 'pw' });

    const outcome = await auth.mintExtensionHandoff({
      codeChallenge: CHALLENGE,
      redirectUri: EXTENSION_URI,
    });

    expect(outcome).toMatchObject({ ok: false, reason: 'scheme-not-allowed' });
    expect(requestedPaths(fetchMock)).toEqual(['/api/auth/login']);
  });

  it('answers not-authenticated with no session, without a request', async () => {
    const fetchMock = routedFetch({});
    const auth = authWith(fetchMock);

    const outcome = await auth.mintExtensionHandoff({
      codeChallenge: CHALLENGE,
      redirectUri: EXTENSION_URI,
    });

    expect(outcome).toMatchObject({ ok: false, reason: 'not-authenticated' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('answers unavailable when the route is not deployed', async () => {
    const fetchMock = routedFetch({
      ...loginRoute,
      '/api/auth/extension/handoff': () => envelope(404, undefined),
    });
    const auth = await signedIn(fetchMock);

    const outcome = await auth.mintExtensionHandoff({
      codeChallenge: CHALLENGE,
      redirectUri: EXTENSION_URI,
    });

    expect(outcome).toMatchObject({ ok: false, reason: 'unavailable' });
  });

  it('honours custom paths', async () => {
    const fetchMock = routedFetch({
      ...loginRoute,
      '/custom/handoff': () => jsonResponse({ code: 'minted', expires_in: 60 }),
    });
    const auth = createAuthClient<{ id: string }>({
      parseUser,
      baseUrl: 'https://api.example.test',
      disableProactiveRefresh: true,
      extensionHandoffIds: ALLOWED,
      paths: { extensionHandoff: '/custom/handoff' },
      clientOptions: { fetch: fetchMock, retries: 0 },
    });
    await auth.login({ email: 'person@example.test', password: 'pw' });

    const outcome = await auth.mintExtensionHandoff({
      codeChallenge: CHALLENGE,
      redirectUri: EXTENSION_URI,
    });

    expect(outcome.ok).toBe(true);
  });
});

describe('AuthClient.handOffToExtension', () => {
  it('reads the launch URL and mints', async () => {
    const fetchMock = routedFetch({
      ...loginRoute,
      '/api/auth/extension/handoff': () =>
        jsonResponse({ code: 'minted', expires_in: 60 }),
    });
    const auth = await signedIn(fetchMock);
    const url = extensionHandoffLaunchUrl({
      origin: ORIGIN,
      challenge: CHALLENGE,
      redirectUri: CHROMIUMAPP_URI,
      state: STATE,
      allowedExtensionIds: ALLOWED,
    });

    const outcome = await auth.handOffToExtension({ url });

    expect(outcome).toMatchObject({
      ok: true,
      callbackUrl: `${CHROMIUMAPP_URI}#code=minted&state=${STATE}`,
    });
  });

  it('refuses a launch URL naming an unknown extension without a request', async () => {
    const fetchMock = routedFetch(loginRoute);
    const auth = await signedIn(fetchMock);
    const url = `${ORIGIN}${EXTENSION_HANDOFF_PAGE_PATH}?code_challenge=${CHALLENGE}&redirect_uri=${encodeURIComponent('https://evil.test/')}`;

    const outcome = await auth.handOffToExtension({ url });

    expect(outcome).toMatchObject({ ok: false, reason: 'invalid-request' });
    expect(requestedPaths(fetchMock)).toEqual(['/api/auth/login']);
  });
});

describe('AuthClient.exchangeExtensionHandoff', () => {
  it('posts the code, verifier and redirect URI and adopts the session', async () => {
    const fetchMock = routedFetch({
      '/api/auth/extension/token': () =>
        jsonResponse({
          access_token: EXTENSION_TOKEN,
          expires_in: 900,
          user: { id: 'u1' },
        }),
    });
    const auth = authWith(fetchMock);

    const outcome = await auth.exchangeExtensionHandoff({
      code: 'minted',
      codeVerifier: VERIFIER,
      redirectUri: EXTENSION_URI,
    });

    expect(outcome).toEqual({ ok: true, user: { id: 'u1' }, expiresIn: 900 });
    expect(bodyOf(fetchMock, '/api/auth/extension/token')).toEqual({
      code: 'minted',
      code_verifier: VERIFIER,
      redirect_uri: EXTENSION_URI,
    });
    expect(auth.getAccessToken()).toBe(EXTENSION_TOKEN);
  });

  it('refuses an unknown extension and a malformed verifier without a request', async () => {
    const fetchMock = routedFetch({});
    const auth = authWith(fetchMock);

    expect(
      await auth.exchangeExtensionHandoff({
        code: 'minted',
        codeVerifier: VERIFIER,
        redirectUri: `chrome-extension://${OTHER_ID}/cb.html`,
      })
    ).toMatchObject({ ok: false, reason: 'scheme-not-allowed' });
    expect(
      await auth.exchangeExtensionHandoff({
        code: 'minted',
        codeVerifier: 'short',
        redirectUri: EXTENSION_URI,
      })
    ).toMatchObject({ ok: false, reason: 'invalid' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('answers invalid when the server refuses the code', async () => {
    const fetchMock = routedFetch({
      '/api/auth/extension/token': () => envelope(400, 'HANDOFF_INVALID'),
    });
    const auth = authWith(fetchMock);

    const outcome = await auth.exchangeExtensionHandoff({
      code: 'minted',
      codeVerifier: VERIFIER,
      redirectUri: EXTENSION_URI,
    });

    expect(outcome).toMatchObject({ ok: false, reason: 'invalid' });
    expect(auth.getAccessToken()).toBeNull();
  });
});

describe('AuthClient.completeExtensionHandoff', () => {
  it('reads the callback fragment, checks the state and exchanges', async () => {
    const fetchMock = routedFetch({
      '/api/auth/extension/token': () =>
        jsonResponse({ access_token: EXTENSION_TOKEN, user: { id: 'u1' } }),
    });
    const auth = authWith(fetchMock);

    const outcome = await auth.completeExtensionHandoff({
      url: `${CHROMIUMAPP_URI}#code=minted&state=${STATE}`,
      codeVerifier: VERIFIER,
      state: STATE,
    });

    expect(outcome.ok).toBe(true);
    expect(bodyOf(fetchMock, '/api/auth/extension/token')).toMatchObject({
      redirect_uri: CHROMIUMAPP_URI,
    });
  });

  it('refuses a state mismatch without a request', async () => {
    const fetchMock = routedFetch({});
    const auth = authWith(fetchMock);

    const outcome = await auth.completeExtensionHandoff({
      url: `${CHROMIUMAPP_URI}#code=minted&state=planted`,
      codeVerifier: VERIFIER,
      state: STATE,
    });

    expect(outcome).toMatchObject({ ok: false, reason: 'invalid' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
