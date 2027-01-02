/**
 * Test helpers for components that read the session through `@webbpulse/auth`.
 * Runner agnostic: nothing here imports vitest, jest or a testing library, so a
 * stub client works under any runner and the wrapper drops into any render
 * function that takes a wrapper component.
 *
 * @packageDocumentation
 */

import { createElement, type ReactNode } from 'react';
import {
  AuthClient,
  type AuthState,
  type SignOutOutcome,
} from './auth-client.js';
import { AuthProvider, type AuthProviderProps } from './react.js';
import { STUB_ACCESS_TOKEN } from './testing-fetch.js';

export {
  STUB_ACCESS_TOKEN,
  STUB_API_BASE_URL,
  STUB_REQUEST_ID,
  errorResponse,
  jsonResponse,
  mockFetch,
  signedInAuthClient,
  stubAccessToken,
  stubAuthClient,
  stubAuthenticator,
  tokenResponse,
  unauthorizedResponse,
  type HttpMethod,
  type MockFetch,
  type MockFetchOptions,
  type RecordedRequest,
  type RouteAnswer,
  type RouteKey,
  type RouteResponse,
  type RouteTable,
  type StubAuthClientOptions,
  type StubAuthenticator,
  type UnroutedBehavior,
} from './testing-fetch.js';

/**
 * The session a stub client starts in: a signed-in user, signed out, or a
 * session still being restored, which every guard answers with its fallback.
 */
export type StubAuthSession<TUser> = { user: TUser } | 'signed-out' | 'loading';

const STUB_BASE_URL = 'https://auth-stub.invalid';

/**
 * Builds the full auth state a stub session stands for.
 *
 * @param session - The session to describe.
 * @returns The auth state a real client would hold in that session.
 */
export function stubAuthState<TUser>(
  session: StubAuthSession<TUser>
): AuthState<TUser> {
  const base: AuthState<TUser> = {
    status: 'anonymous',
    user: null,
    hasAccessToken: false,
    error: null,
    sessionEnded: null,
    pendingMfa: null,
    settled: true,
    retryAt: null,
    signOutUnconfirmed: false,
  };
  if (session === 'signed-out') {
    return base;
  }
  if (session === 'loading') {
    return { ...base, status: 'loading', settled: false };
  }
  return {
    ...base,
    status: 'authenticated',
    user: session.user,
    hasAccessToken: true,
  };
}

/**
 * Refuses every request, so a stub client never reaches the network.
 *
 * @returns A rejected promise naming the stub.
 */
function refuseRequest(): Promise<Response> {
  return Promise.reject(
    new Error(
      'createStubAuthClient: the stub makes no network requests. Stub the method the component under test calls.'
    )
  );
}

/**
 * An {@link AuthClient} whose session is held in memory rather than restored
 * from the identity service. `initialize`, `refresh`, `waitForToken` and
 * `logout` answer from that session without a request; every other method
 * rejects, so a test stubs the ones its component calls.
 */
export class StubAuthClient<TUser> extends AuthClient<TUser> {
  private stubState: AuthState<TUser>;
  private readonly stubListeners = new Set<(state: AuthState<TUser>) => void>();

  /**
   * Constructs a stub client in a given session.
   *
   * @param session - The session to start in.
   */
  constructor(session: StubAuthSession<TUser>) {
    super({
      baseUrl: STUB_BASE_URL,
      clientOptions: { fetch: refuseRequest, retries: 0 },
    });
    this.stubState = stubAuthState(session);
  }

  /**
   * The stub's current state. Stable by reference until {@link patch}.
   *
   * @returns The current state.
   */
  override getState(): AuthState<TUser> {
    return this.stubState;
  }

  /**
   * Subscribes to the stub's state changes.
   *
   * @param listener - Called with the new state on each change.
   * @returns A function that removes the listener.
   */
  override subscribe(listener: (state: AuthState<TUser>) => void): () => void {
    this.stubListeners.add(listener);
    return () => {
      this.stubListeners.delete(listener);
    };
  }

  /**
   * Moves the stub to another session and notifies subscribers. Wrap the call
   * in the renderer's `act` when a tree is mounted.
   *
   * @param session - The session to move to.
   */
  moveTo(session: StubAuthSession<TUser>): void {
    this.patch(stubAuthState(session));
  }

  /**
   * Changes fields of the stub's state and notifies subscribers, for a state
   * no {@link StubAuthSession} names, such as a pending MFA challenge. Wrap the
   * call in the renderer's `act` when a tree is mounted.
   *
   * @param fields - The fields to change.
   */
  patch(fields: Partial<AuthState<TUser>>): void {
    this.stubState = { ...this.stubState, ...fields };
    for (const listener of this.stubListeners) {
      listener(this.stubState);
    }
  }

  /**
   * The stub's access token: {@link STUB_ACCESS_TOKEN} while signed in.
   *
   * @returns The access token, or null.
   */
  override getAccessToken(): string | null {
    return this.stubState.hasAccessToken ? STUB_ACCESS_TOKEN : null;
  }

  /**
   * Answers at once with the stub's access token.
   *
   * @returns The access token, or null.
   */
  override waitForToken(): Promise<string | null> {
    return Promise.resolve(this.getAccessToken());
  }

  /**
   * Answers with the stub's user, without a silent refresh.
   *
   * @returns The user, or null.
   */
  override initialize(): Promise<TUser | null> {
    return Promise.resolve(this.stubState.user);
  }

  /**
   * Answers with the stub's access token, rotating nothing.
   *
   * @returns The access token, or null.
   */
  override refresh(): Promise<string | null> {
    return this.waitForToken();
  }

  /**
   * Signs the stub out without a request.
   *
   * @returns `confirmed`, once the stub is signed out.
   */
  override logout(): Promise<SignOutOutcome> {
    this.moveTo('signed-out');
    return Promise.resolve('confirmed');
  }

  /** Drops every subscriber. */
  override dispose(): void {
    this.stubListeners.clear();
    super.dispose();
  }
}

/**
 * Creates an auth client fixed in a session, for `<AuthProvider client
 * initializeOnMount={false}>` or a typed provider from `createAuthContext`. The
 * client is a real {@link AuthClient}, so the guards in
 * `@webbpulse/auth/react-router` and every hook read it as they would in the
 * app, and no module mock is needed.
 *
 * @param session - `{ user }` for signed in, `'signed-out'` or `'loading'`.
 * @example
 * ```tsx
 * render(<App />, { wrapper: createAuthWrapper(createStubAuthClient({ user })) });
 * render(<App />, { wrapper: createAuthWrapper(createStubAuthClient('signed-out')) });
 * ```
 * @returns The stub client.
 */
export function createStubAuthClient<TUser>(
  session: StubAuthSession<TUser>
): StubAuthClient<TUser> {
  return new StubAuthClient(session);
}

/** Options for {@link createAuthWrapper}. */
export interface AuthWrapperOptions<TUser> {
  /**
   * The provider to render, such as the `AuthProvider` of a typed context from
   * `createAuthContext`. Defaults to the untyped {@link AuthProvider}.
   */
  provider?: (props: AuthProviderProps<TUser>) => ReactNode;
  /**
   * Whether the provider restores the session on mount. Defaults to false,
   * which suits {@link createStubAuthClient}; pass true for a fetch-driven
   * client from {@link stubAuthClient} so its stubbed refresh settles it.
   */
  initializeOnMount?: boolean;
}

/** A component that renders its children beneath an auth provider. */
export type AuthWrapper = (props: { children?: ReactNode }) => ReactNode;

/**
 * Creates a wrapper component that puts a client in an auth provider, without
 * the silent refresh on mount unless asked, for a test renderer's `wrapper` option or to
 * wrap a tree by hand.
 *
 * @param client - The client to provide, usually from
 *   {@link createStubAuthClient}.
 * @param options - The provider to render, and whether it initializes on
 *   mount.
 * @returns The wrapper component.
 */
export function createAuthWrapper<TUser>(
  client: AuthClient<TUser>,
  options: AuthWrapperOptions<TUser> = {}
): AuthWrapper {
  const Provider = options.provider ?? AuthProvider;
  const initializeOnMount = options.initializeOnMount ?? false;
  return function AuthTestWrapper({ children }): ReactNode {
    return createElement(Provider, {
      client,
      initializeOnMount,
      children,
    });
  };
}
