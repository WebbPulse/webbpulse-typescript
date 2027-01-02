/**
 * Fetch-driven test helpers for `@webbpulse/auth/testing`: canned responses, a
 * route-table `fetch` that records every request, a real {@link AuthClient}
 * over a stubbed `fetch`, and a WebAuthn authenticator that records its
 * ceremonies. Runner agnostic like the rest of the entry: spies record their
 * calls in plain arrays rather than returning a runner's mock.
 *
 * @packageDocumentation
 */

import {
  createAuthClient,
  type AuthClient,
  type AuthClientOptions,
} from './auth-client.js';
import type { WebAuthnAdapter } from './passkeys.js';

/** The origin a fetch-driven stub client talks to unless told otherwise. */
export const STUB_API_BASE_URL = 'https://api.test';

/**
 * An unsigned access token that names an account, which is what the client
 * requires of every token it accepts.
 *
 * @param accountId - The account the token names. Defaults to `stub-user`.
 * @param id - Tells apart tokens for the same account. Defaults to `stub`.
 * @returns The token.
 */
export function stubAccessToken(accountId = 'stub-user', id = 'stub'): string {
  const encode = (value: Record<string, string>): string =>
    btoa(JSON.stringify(value)).replace(/=+$/, '');
  return `${encode({ alg: 'none' })}.${encode({ sub: accountId, jti: id })}.stub`;
}

/**
 * The access token a signed-in stub client hands out, and the one
 * {@link tokenResponse} answers with by default.
 */
export const STUB_ACCESS_TOKEN = stubAccessToken();

/** The request id every canned error envelope carries. */
export const STUB_REQUEST_ID = 'r-test';

/**
 * A JSON `Response`. A 204 carries no body, as the Fetch standard requires.
 *
 * @param body - The value to serialize.
 * @param status - The HTTP status. Defaults to 200.
 * @returns The response.
 */
export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/**
 * The shared error envelope the backend answers a failed request with.
 *
 * @param status - The HTTP status.
 * @param message - The human-readable message.
 * @returns The response.
 */
export function errorResponse(status: number, message: string): Response {
  return jsonResponse(
    { success: false, status, message, request_id: STUB_REQUEST_ID },
    status
  );
}

/**
 * The 401 envelope the backend answers with when there is no session, so a
 * refresh through it leaves the client anonymous.
 *
 * @param message - The message the envelope carries. Defaults to `No session.`.
 * @returns The response.
 */
export function unauthorizedResponse(message = 'No session.'): Response {
  return errorResponse(401, message);
}

/**
 * The body a successful login or refresh answers with.
 *
 * @param token - The access token. Defaults to
 *   {@link STUB_ACCESS_TOKEN}.
 * @param expiresIn - The token lifetime in seconds. Defaults to 3600.
 * @returns The response.
 */
export function tokenResponse(
  token = STUB_ACCESS_TOKEN,
  expiresIn = 3600
): Response {
  return jsonResponse({ access_token: token, expires_in: expiresIn });
}

/** The HTTP methods a route key names. */
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** A route table key: the method and the path, such as `POST /api/auth/refresh`. */
export type RouteKey = `${HttpMethod} /${string}`;

/** One request a {@link mockFetch} double received. */
export interface RecordedRequest {
  /** The upper-cased method. */
  method: string;
  /** The URL exactly as the caller passed it. */
  url: string;
  /** The URL's path, which the route table is keyed on. */
  path: string;
  /** The URL's query string. */
  query: URLSearchParams;
  /** The body parsed as JSON, the raw body when it is not JSON, or undefined. */
  body: unknown;
  /** The request headers. */
  headers: Headers;
}

/** A route's answer as data: a status, defaulting to 200, and a JSON body. */
export interface RouteAnswer {
  /** The HTTP status. Defaults to 200. */
  status?: number;
  /** The value to serialize. Omitted, the response has no body. */
  body?: unknown;
}

/**
 * What a route answers with: an answer, a ready-made `Response`, or a function
 * of the recorded request returning either.
 */
export type RouteResponse =
  | RouteAnswer
  | Response
  | ((request: RecordedRequest) => RouteAnswer | Response);

/** The route table: a {@link RouteKey} to what it answers with. */
export type RouteTable = { [key: RouteKey]: RouteResponse };

/** What a {@link mockFetch} double does with a request no route matches. */
export type UnroutedBehavior = 'not-found' | 'reject';

/** Options for {@link mockFetch}. */
export interface MockFetchOptions {
  /**
   * `'not-found'`, the default, answers an unrouted request with a 404
   * envelope naming the route; `'reject'` rejects the fetch with an error
   * naming it, which the client surfaces as a network error.
   */
  unrouted?: UnroutedBehavior;
  /** The origin a relative URL resolves against. Defaults to {@link STUB_API_BASE_URL}. */
  baseUrl?: string;
}

/** A route-table `fetch` double and what it has seen. */
export interface MockFetch {
  /** The double to hand a client as its `fetch`. */
  fetch: typeof globalThis.fetch;
  /** Every request received, in order. */
  readonly requests: RecordedRequest[];
  /** The requests no route matched, in order. */
  readonly unrouted: RecordedRequest[];
  /**
   * Adds a route, or replaces one, mid-test.
   *
   * @param key - The route to answer.
   * @param response - What it answers with.
   */
  route(key: RouteKey, response: RouteResponse): void;
}

/**
 * Parses a request body back into a value.
 *
 * @param body - The body the caller passed.
 * @returns The parsed JSON, the raw body when it is not JSON, or undefined.
 */
function readBody(body: BodyInit | null | undefined): unknown {
  if (body === undefined || body === null) {
    return undefined;
  }
  if (typeof body !== 'string') {
    return body;
  }
  try {
    const parsed: unknown = JSON.parse(body);
    return parsed;
  } catch {
    return body;
  }
}

/**
 * Records a fetch call.
 *
 * @param input - The fetch input.
 * @param init - The fetch init.
 * @param baseUrl - The origin a relative URL resolves against.
 * @returns The recorded request.
 */
function recordRequest(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  baseUrl: string
): RecordedRequest {
  const request = typeof input === 'object' && 'method' in input ? input : null;
  const url =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url;
  const parsed = new URL(url, baseUrl);
  return {
    method: (init?.method ?? request?.method ?? 'GET').toUpperCase(),
    url,
    path: parsed.pathname,
    query: parsed.searchParams,
    body: readBody(init?.body),
    headers: new Headers(init?.headers ?? request?.headers),
  };
}

/**
 * Turns a route's answer into a response.
 *
 * @param handler - What the route answers with.
 * @param request - The recorded request.
 * @returns The response.
 */
function answer(handler: RouteResponse, request: RecordedRequest): Response {
  const result = typeof handler === 'function' ? handler(request) : handler;
  if (result instanceof Response) {
    return result;
  }
  const status = result.status ?? 200;
  return result.body === undefined
    ? new Response(null, { status })
    : jsonResponse(result.body, status);
}

/**
 * Creates a `fetch` double that serves a route table keyed by method and path
 * and records every request, so a test asserts on the exact request a client
 * built. A route answering with a function sees the recorded request.
 *
 * @param routes - The initial route table.
 * @param options - What an unrouted request gets, and the base for relative URLs.
 * @example
 * ```ts
 * const api = mockFetch({
 *   'POST /api/auth/refresh': { body: { access_token: 't', expires_in: 600 } },
 * });
 * const client = stubAuthClient({ fetch: api.fetch, user });
 * await client.initialize();
 * expect(api.requests.map((r) => `${r.method} ${r.path}`)).toEqual([
 *   'POST /api/auth/refresh',
 * ]);
 * ```
 * @returns The double, its recorded requests and a way to add routes.
 */
export function mockFetch(
  routes: RouteTable = {},
  options: MockFetchOptions = {}
): MockFetch {
  const table = new Map<string, RouteResponse>(Object.entries(routes));
  const requests: RecordedRequest[] = [];
  const unrouted: RecordedRequest[] = [];
  const baseUrl = options.baseUrl ?? STUB_API_BASE_URL;
  const behavior = options.unrouted ?? 'not-found';

  const fetchDouble: typeof globalThis.fetch = (input, init) => {
    const request = recordRequest(input, init, baseUrl);
    requests.push(request);
    const key = `${request.method} ${request.path}`;
    const handler = table.get(key);
    if (handler !== undefined) {
      return Promise.resolve(answer(handler, request));
    }
    unrouted.push(request);
    const message = `mockFetch: no route for ${key}.`;
    if (behavior === 'reject') {
      return Promise.reject(new Error(message));
    }
    return Promise.resolve(errorResponse(404, message));
  };

  return {
    fetch: fetchDouble,
    requests,
    unrouted,
    route(key, response): void {
      table.set(key, response);
    },
  };
}

/** A WebAuthn adapter that answers every ceremony and records its options. */
export interface StubAuthenticator extends WebAuthnAdapter {
  /** The options each `create` call received, in order. */
  readonly createCalls: unknown[];
  /** The options each `get` call received, in order. */
  readonly getCalls: unknown[];
}

/**
 * Creates a stand-in for `navigator.credentials` that answers every
 * registration and assertion with one public-key credential, for the
 * `webAuthn` option of {@link stubAuthClient} or `createAuthClient`.
 *
 * @param credentialId - The id of the credential every ceremony returns.
 * @returns The authenticator, recording the options of each call.
 */
export function stubAuthenticator(credentialId = 'cred-1'): StubAuthenticator {
  const credential = { id: credentialId, type: 'public-key' };
  const createCalls: unknown[] = [];
  const getCalls: unknown[] = [];
  return {
    createCalls,
    getCalls,
    create(options: unknown): Promise<unknown> {
      createCalls.push(options);
      return Promise.resolve(credential);
    },
    get(options: unknown): Promise<unknown> {
      getCalls.push(options);
      return Promise.resolve(credential);
    },
  };
}

/** Options for {@link stubAuthClient}: any client option but the transport. */
export interface StubAuthClientOptions<TUser> extends Omit<
  AuthClientOptions<TUser>,
  'client' | 'clientOptions'
> {
  /** Answers every request. Defaults to a 401, so the client stays anonymous. */
  fetch?: typeof globalThis.fetch;
  /**
   * The user the client reports once it holds a token, supplied through
   * `loadUser`. Ignored when `loadUser` is given. Defaults to null.
   */
  user?: TUser | null;
}

/**
 * Creates a real {@link AuthClient} over a stubbed `fetch`, so a test drives
 * the same state machine the guards run against in a browser. Retries and the
 * proactive refresh timer are off unless the options turn the timer back on.
 * The client starts unsettled: render it under an `AuthProvider` that
 * initializes on mount, or `await client.initialize()` first.
 *
 * @param options - The stubbed `fetch`, the user, and any other client option.
 * @returns The client.
 */
export function stubAuthClient<TUser = unknown>(
  options: StubAuthClientOptions<TUser> = {}
): AuthClient<TUser> {
  const { fetch, user = null, loadUser, ...rest } = options;
  return createAuthClient<TUser>({
    baseUrl: STUB_API_BASE_URL,
    disableProactiveRefresh: true,
    ...rest,
    loadUser: loadUser ?? ((): Promise<TUser | null> => Promise.resolve(user)),
    clientOptions: {
      fetch:
        fetch ??
        ((): Promise<Response> => Promise.resolve(unauthorizedResponse())),
      retries: 0,
    },
  });
}

/**
 * Creates a fetch-driven client whose every request answers with a live token,
 * so it reports `user` once initialized.
 *
 * @param user - The signed-in user.
 * @param options - Any other {@link stubAuthClient} option but the transport.
 * @returns The client.
 */
export function signedInAuthClient<TUser>(
  user: TUser,
  options: Omit<StubAuthClientOptions<TUser>, 'fetch' | 'user'> = {}
): AuthClient<TUser> {
  return stubAuthClient<TUser>({
    ...options,
    user,
    fetch: () => Promise.resolve(tokenResponse()),
  });
}
