/**
 * React bindings. A separate entry point so the core package stays framework
 * free and an application that only needs it never pulls React into its bundle.
 */
import {
  createContext,
  createElement,
  type Context,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { clearSharedReads } from '@webbpulse/api-client';
import { clearPolledQueryCache } from '@webbpulse/api-client/react';
import type { AuthClient, AuthState } from './auth-client.js';
import {
  readLinkToken,
  VERIFY_EMAIL_PATH,
  type EmailRequestOutcome,
  type LinkRefused,
} from './email-flows.js';
import type { AuthSessionEndedError } from './errors.js';
import {
  conditionalMediationAvailable,
  passkeysSupported,
  type PasskeySignInOutcome,
} from './passkeys.js';
import {
  readOAuthCallback,
  stripOAuthParams,
  type OAuthCallbackResult,
} from './oauth.js';
import type { SessionManager, SessionState } from './session.js';
import {
  useSignInFlowFor,
  type SignInFlow,
  type SignInFlowOptions,
} from './signin-flow-react.js';
import {
  useProactiveStepUpGate,
  useStepUpGate,
  type ProactiveStepUp,
  type ProactiveStepUpOptions,
  type ReactiveStepUpOptions,
  type StepUpGate,
} from './step-up-react.js';
import { readSubject } from './token-claims.js';

export type {
  ProactiveStepUp,
  ProactiveStepUpOptions,
  ProactiveStepUpStage,
  ReactiveStepUpOptions,
  StepUpFailure,
  StepUpGate,
  StepUpMethod,
} from './step-up-react.js';

export { useStepUpDialog } from './step-up-dialog-react.js';

export type {
  StepUpDialogOptions,
  StepUpDialogState,
  StepUpFactor,
} from './step-up-dialog-react.js';

export type {
  SecondFactor,
  SecondFactorChallenge,
  SignInFlow,
  SignInFlowOptions,
  SignInStage,
} from './signin-flow-react.js';

/**
 * A manager of any user type and the untyped credentials, the type the default
 * {@link SessionProvider} takes.
 *
 * @deprecated Use {@link AnyAuthClient} instead. Removed in the next major.
 */
export type AnySessionManager = SessionManager<unknown, unknown>;

/**
 * Props for {@link SessionProvider}.
 *
 * @deprecated Use {@link AuthProviderProps} instead. Removed in the next major.
 */
export interface SessionProviderProps<TUser = unknown, TCredentials = unknown> {
  /** The manager to expose. Construct it once, outside the component tree. */
  manager: SessionManager<TUser, TCredentials>;
  /** Fetches the current user on mount. Defaults to true. */
  refreshOnMount?: boolean;
  children: ReactNode;
}

/**
 * What {@link useSession} returns.
 *
 * @deprecated Use {@link UseAuthResult} instead. Removed in the next major.
 */
export interface UseSessionResult<
  TUser,
  TCredentials,
> extends SessionState<TUser> {
  /**
   * Whether a session is held. True while a call is in flight on a session that
   * already had a user, since a guard redirecting on `!isAuthenticated` would
   * otherwise eject a signed in user for the duration of every later call.
   */
  isAuthenticated: boolean;
  /**
   * True only until the session has settled once. It answers "is the session
   * still unknown", so a route guard can hold a tree back on it and will not
   * unmount that tree again when a later call is in flight. Gate a button
   * spinner on {@link UseSessionResult.isBusy} instead.
   */
  isLoading: boolean;
  /**
   * True while a session call is in flight, whether or not the session has
   * settled. The flag for a button spinner or a disabled form, never for
   * mounting or unmounting a route.
   */
  isBusy: boolean;
  login: (credentials: TCredentials) => Promise<TUser | null>;
  logout: () => Promise<void>;
  refresh: () => Promise<TUser | null>;
}

/**
 * A session provider and hooks bound to one context typed to a user and a
 * credential shape.
 *
 * @deprecated Use {@link TypedAuth} instead. Removed in the next major.
 */
export interface TypedSession<TUser, TCredentials> {
  /** Puts a manager of this context's types in context. */
  SessionProvider: (
    props: SessionProviderProps<TUser, TCredentials>
  ) => ReactNode;
  /** Returns this context's manager. Throws outside its provider. */
  useSessionManager: () => SessionManager<TUser, TCredentials>;
  /** Subscribes to this context's session state. */
  useSessionState: () => SessionState<TUser>;
  /** The session state and flows, typed to this context. */
  useSession: () => UseSessionResult<TUser, TCredentials>;
}

/**
 * Runs the manager's refresh on mount when asked to.
 *
 * @param manager - The manager to refresh.
 * @param refreshOnMount - Whether to refresh.
 */
function useRefreshOnMount<TUser, TCredentials>(
  manager: SessionManager<TUser, TCredentials>,
  refreshOnMount: boolean
): void {
  useEffect(() => {
    if (refreshOnMount) {
      void manager.refresh();
    }
  }, [manager, refreshOnMount]);
}

/**
 * Reads a manager out of a context, throwing outside its provider.
 *
 * @param context - The context to read.
 * @returns The manager.
 * @throws Error when called outside a provider.
 */
function useSessionManagerFrom<TUser, TCredentials>(
  context: Context<SessionManager<TUser, TCredentials> | null>
): SessionManager<TUser, TCredentials> {
  const manager = useContext(context);
  if (manager === null) {
    throw new Error('useSessionManager must be used within a SessionProvider.');
  }
  return manager;
}

/**
 * Subscribes to a manager's state through `useSyncExternalStore`, so the
 * manager stays the single source of truth and concurrent rendering cannot tear
 * a component onto a stale snapshot.
 *
 * @param manager - The manager to subscribe to.
 * @returns The session state.
 */
function useSessionStateOf<TUser, TCredentials>(
  manager: SessionManager<TUser, TCredentials>
): SessionState<TUser> {
  const subscribe = useCallback(
    (onChange: () => void) => manager.subscribe(onChange),
    [manager]
  );
  const getSnapshot = useCallback(() => manager.getState(), [manager]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * The session state and flows of one manager.
 *
 * @param manager - The manager the flows run on.
 * @returns The session state and flows.
 */
function useSessionOf<TUser, TCredentials>(
  manager: SessionManager<TUser, TCredentials>
): UseSessionResult<TUser, TCredentials> {
  const state = useSessionStateOf(manager);

  const login = useCallback(
    async (credentials: TCredentials) => {
      const result = await manager.login(credentials);
      return result.user;
    },
    [manager]
  );

  const logout = useCallback(() => manager.logout(), [manager]);
  const refresh = useCallback(() => manager.refresh(), [manager]);

  return useMemo(
    () => ({
      ...state,
      isAuthenticated:
        state.status === 'authenticated' ||
        (state.status === 'loading' && state.hadUser),
      isLoading: !state.settled,
      isBusy: state.status === 'loading',
      login,
      logout,
      refresh,
    }),
    [state, login, logout, refresh]
  );
}

const SessionManagerContext = createContext<AnySessionManager | null>(null);

/**
 * Puts a `SessionManager` in context.
 *
 * @deprecated Use {@link AuthProvider} instead. Removed in the next major.
 * @returns The provider element.
 */
export function SessionProvider({
  manager,
  refreshOnMount = true,
  children,
}: SessionProviderProps): ReactNode {
  useRefreshOnMount(manager, refreshOnMount);
  return createElement(
    SessionManagerContext.Provider,
    { value: manager },
    children
  );
}

/**
 * Returns the manager from context, its user and credentials untyped. Throws
 * outside a provider. A typed manager goes through
 * {@link createSessionContext}.
 *
 * @deprecated Use {@link useAuthClient} instead. Removed in the next major.
 * @returns The session manager.
 * @throws Error when called outside a provider.
 */
export function useSessionManager(): AnySessionManager {
  return useSessionManagerFrom(SessionManagerContext);
}

/**
 * Subscribes to session state through `useSyncExternalStore`.
 *
 * @deprecated Use {@link useAuthState} instead. Removed in the next major.
 * @returns The session state.
 */
export function useSessionState(): SessionState<unknown> {
  return useSessionStateOf(useSessionManager());
}

/**
 * The hook application code uses for session state and the session flows.
 *
 * @deprecated Use {@link useAuth} instead, which adds the passkey, OAuth, TOTP
 * and email flows. Removed in the next major.
 * @returns The session state and flows.
 */
export function useSession(): UseSessionResult<unknown, unknown> {
  return useSessionOf(useSessionManager());
}

/**
 * Creates a session provider and hooks typed to a user and a credential shape.
 * The context holds a manager of exactly those types, so the hooks hand it back
 * without erasing anything.
 *
 * @deprecated Use {@link createAuthContext} instead. Removed in the next major.
 * @returns The typed provider and hooks.
 */
export function createSessionContext<TUser, TCredentials>(): TypedSession<
  TUser,
  TCredentials
> {
  const context = createContext<SessionManager<TUser, TCredentials> | null>(
    null
  );

  /**
   * Puts a typed manager in context.
   *
   * @returns The provider element.
   */
  function TypedSessionProvider({
    manager,
    refreshOnMount = true,
    children,
  }: SessionProviderProps<TUser, TCredentials>): ReactNode {
    useRefreshOnMount(manager, refreshOnMount);
    return createElement(context.Provider, { value: manager }, children);
  }

  /**
   * Returns the typed manager. Throws outside its provider.
   *
   * @returns The session manager.
   */
  function useTypedSessionManager(): SessionManager<TUser, TCredentials> {
    return useSessionManagerFrom(context);
  }

  /**
   * Subscribes to the typed manager's state.
   *
   * @returns The session state.
   */
  function useTypedSessionState(): SessionState<TUser> {
    return useSessionStateOf(useTypedSessionManager());
  }

  /**
   * The typed session state and flows.
   *
   * @returns The session state and flows.
   */
  function useTypedSession(): UseSessionResult<TUser, TCredentials> {
    return useSessionOf(useTypedSessionManager());
  }

  return {
    SessionProvider: TypedSessionProvider,
    useSessionManager: useTypedSessionManager,
    useSessionState: useTypedSessionState,
    useSession: useTypedSession,
  };
}

/**
 * An auth client of any user type, the type the default {@link AuthProvider}
 * takes. `AuthClient` is covariant in its user, so every typed client is one.
 */
export type AnyAuthClient = AuthClient<unknown>;

const AuthClientContext = createContext<AnyAuthClient | null>(null);

/** Props for {@link AuthProvider}. */
export interface AuthProviderProps<TUser = unknown> {
  /** The client to expose. Construct it once, outside the component tree. */
  client: AuthClient<TUser>;
  /**
   * Runs the silent refresh on mount. Defaults to true; without it an in-memory
   * token does not survive a reload.
   */
  initializeOnMount?: boolean;
  /**
   * Called once each time the session ends, on top of whatever the client's own
   * `onSessionEnded` option does. It fires on an ordinary 401 expiry as well as
   * on a non-401 failure, and not on a startup refresh that found no cookie.
   */
  onSessionEnded?: (error: AuthSessionEndedError) => void;
  children: ReactNode;
}

/**
 * Who a session belongs to: signed out, or signed in as `subject`, the access
 * token's `sub` claim, which is null when the token carries none.
 */
type SessionIdentity =
  | { readonly signedIn: false }
  | { readonly signedIn: true; readonly subject: string | null };

const SIGNED_OUT: SessionIdentity = { signedIn: false };

/**
 * The identity a state settles on, or undefined while the session is unknown
 * or a call is in flight, so a transient status never reads as a change.
 *
 * @param client - The client whose access token names the subject.
 * @param state - The state to read.
 * @returns The identity, or undefined when the state settles none.
 */
function settledIdentity(
  client: AnyAuthClient,
  state: AuthState<unknown>
): SessionIdentity | undefined {
  if (state.status === 'anonymous') {
    return SIGNED_OUT;
  }
  if (state.status !== 'authenticated') {
    return undefined;
  }
  return { signedIn: true, subject: readSubject(heldAccessToken(client)) };
}

/**
 * The client's access token, or null from a test stub that does not implement
 * `getAccessToken`, which the provider runs against without it.
 *
 * @param client - The client to read.
 * @returns The access token, or null.
 */
function heldAccessToken(client: AnyAuthClient): string | null {
  if (typeof Reflect.get(client, 'getAccessToken') !== 'function') {
    return null;
  }
  return client.getAccessToken();
}

/**
 * Whether moving between two identities leaves data read for the first one
 * on screen for someone else: a sign-out, or a sign-in to another subject.
 * A subject the token does not name is never taken for a different one.
 *
 * @param previous - The identity the cached reads were made under.
 * @param next - The identity now settled.
 * @returns True when the cached reads must go.
 */
function leavesIdentity(
  previous: SessionIdentity,
  next: SessionIdentity
): boolean {
  if (!previous.signedIn) {
    return false;
  }
  if (!next.signedIn) {
    return true;
  }
  return (
    previous.subject !== null &&
    next.subject !== null &&
    previous.subject !== next.subject
  );
}

/**
 * Empties the shared polled query cache and the shared reads of
 * `@webbpulse/api-client` whenever the signed-in identity changes: on a
 * sign-out, and on a sign-in to a different subject. It clears inside the
 * client's state notification, before React renders the new identity, so no
 * component mounted for the next user paints the previous user's data. The
 * first sign-in of a page load clears nothing, so a cache restored from
 * persistence survives it, and a token refresh for the same subject is not a
 * change.
 *
 * @param client - The client whose session is watched.
 */
function useIdentityCacheClear(client: AnyAuthClient): void {
  useEffect(() => {
    let current = settledIdentity(client, client.getState()) ?? SIGNED_OUT;
    return client.subscribe(() => {
      const next = settledIdentity(client, client.getState());
      if (next === undefined) {
        return;
      }
      if (leavesIdentity(current, next)) {
        clearPolledQueryCache();
        clearSharedReads();
      }
      if (next.signedIn && next.subject === null && current.signedIn) {
        return;
      }
      current = next;
    });
  }, [client]);
}

/**
 * Puts an {@link AuthClient} in context, runs the silent refresh and fans the
 * session ending out to `onSessionEnded`. Whenever the signed-in identity
 * changes, by a sign-out or a sign-in to a different subject, it empties
 * `@webbpulse/api-client`'s polled query cache and shared reads before the new
 * identity renders, so one user never sees another's cached data in the same
 * tab. Safe under StrictMode's double mount, since `initialize` shares one
 * in-flight request rather than rotating the cookie twice, and the fan-out is
 * keyed on the error identity rather than on the effect running. Its hooks see
 * the user untyped; a typed client goes through {@link createAuthContext},
 * whose provider renders this one.
 *
 * @returns The provider element.
 */
export function AuthProvider({
  client,
  initializeOnMount = true,
  onSessionEnded,
  children,
}: AuthProviderProps): ReactNode {
  useIdentityCacheClear(client);

  useEffect(() => {
    if (initializeOnMount) {
      void client.initialize();
    }
  }, [client, initializeOnMount]);

  return createElement(
    AuthClientContext.Provider,
    { value: client },
    createElement(SessionEndedFanOut, { onSessionEnded }),
    children
  );
}

/**
 * Invokes `onSessionEnded` once per ending. A ref holds the last error the
 * handler saw, so StrictMode's double mount and any later re-render replay
 * nothing, and holds the latest handler so a caller need not memoise it. Its own
 * component so the subscription does not re-render the provider's children.
 *
 * @returns Null, since the component renders no markup.
 */
function SessionEndedFanOut({
  onSessionEnded,
}: {
  onSessionEnded: ((error: AuthSessionEndedError) => void) | undefined;
}): ReactNode {
  const sessionEnded = useSessionEnded();
  const handler = useRef(onSessionEnded);
  handler.current = onSessionEnded;
  const notified = useRef<AuthSessionEndedError | null>(null);

  useEffect(() => {
    if (sessionEnded === null || notified.current === sessionEnded) {
      return;
    }
    notified.current = sessionEnded;
    handler.current?.(sessionEnded);
  }, [sessionEnded]);

  return null;
}

/**
 * Reads a client out of a context, throwing outside its provider.
 *
 * @param context - The context to read.
 * @returns The auth client.
 * @throws Error when called outside a provider.
 */
function useAuthClientFrom<TUser>(
  context: Context<AuthClient<TUser> | null>
): AuthClient<TUser> {
  const client = useContext(context);
  if (client === null) {
    throw new Error('useAuthClient must be used within an AuthProvider.');
  }
  return client;
}

/**
 * Returns the auth client from context, its user untyped. Throws outside a
 * provider. A typed client goes through {@link createAuthContext}.
 *
 * @returns The auth client.
 * @throws Error when called outside a provider.
 */
export function useAuthClient(): AnyAuthClient {
  return useAuthClientFrom(AuthClientContext);
}

/**
 * Subscribes to a client's state through `useSyncExternalStore`, which keeps
 * the client the single source of truth and stops concurrent rendering tearing
 * a component onto a stale snapshot.
 *
 * @param client - The client to subscribe to.
 * @returns The auth state.
 */
function useAuthStateOf<TUser>(client: AuthClient<TUser>): AuthState<TUser> {
  const subscribe = useCallback(
    (onChange: () => void) => client.subscribe(onChange),
    [client]
  );
  const getSnapshot = useCallback(() => client.getState(), [client]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * Subscribes to auth state through `useSyncExternalStore`, the user untyped.
 *
 * @returns The auth state.
 */
export function useAuthState(): AuthState<unknown> {
  return useAuthStateOf(useAuthClient());
}

/**
 * The {@link AuthSessionEndedError} for the current ending, or null while a
 * session is live or was never started. Cleared by the next successful `login`
 * or `initialize`, so a component subscribes to the ending without prop
 * drilling and without reading `error`, which an ordinary 401 expiry leaves null.
 *
 * @returns The ending, or null.
 */
export function useSessionEnded(): AuthSessionEndedError | null {
  return useAuthState().sessionEnded;
}

/** What {@link useAuth} returns. */
export interface UseAuthResult<TUser> extends AuthState<TUser> {
  /**
   * Whether a session is held. True while a token call is in flight on an
   * already authenticated session, since the token outlives the `'loading'`
   * status the call passes through. Without that a guard redirecting on
   * `!isAuthenticated` would eject a signed in user on every later token call.
   */
  isAuthenticated: boolean;
  /**
   * True only until the session has settled once, whether that first settled
   * answer came from the silent refresh on mount or from a login. It answers
   * "is the session still unknown", so a route guard can hold a tree back on it
   * and will not unmount that tree again when a later call is in flight, which
   * would throw away a login form mid-request and lose an MFA challenge with it.
   * Gate a button spinner on {@link UseAuthResult.isBusy} instead.
   */
  isLoading: boolean;
  /**
   * True while a session call is in flight, whether or not the session has
   * settled. The flag for a button spinner or a disabled form, never for
   * mounting or unmounting a route.
   */
  isBusy: boolean;
  login: AuthClient<TUser>['login'];
  completeTotp: AuthClient<TUser>['completeTotp'];
  /**
   * Signs in with a passkey. An MFA challenge is an outcome of this call, to be
   * finished with `completeTotp`.
   */
  signInWithPasskey: AuthClient<TUser>['signInWithPasskey'];
  /**
   * Answers a pending MFA challenge with a passkey instead of a code, for a
   * challenge whose `factors` include `PASSKEY_FACTOR`.
   */
  completeMfaWithPasskey: AuthClient<TUser>['completeMfaWithPasskey'];
  registerPasskey: AuthClient<TUser>['registerPasskey'];
  listPasskeys: AuthClient<TUser>['listPasskeys'];
  renamePasskey: AuthClient<TUser>['renamePasskey'];
  deletePasskey: AuthClient<TUser>['deletePasskey'];
  /** The signed-in user's live sessions, with the calling one marked. */
  listSessions: AuthClient<TUser>['listSessions'];
  /** Signs one of the user's other sessions out. */
  revokeSession: AuthClient<TUser>['revokeSession'];
  /** Signs every one of the user's sessions out except this one. */
  revokeOtherSessions: AuthClient<TUser>['revokeOtherSessions'];
  /** Mails a confirmation link to a new sign-in address. */
  requestEmailChange: AuthClient<TUser>['requestEmailChange'];
  /** Spends an email change link from the new mailbox. */
  confirmEmailChange: AuthClient<TUser>['confirmEmailChange'];
  /**
   * Re-authenticates for a fresher access token with a TOTP or recovery code,
   * for a component gating a sensitive action on freshness rather than on a
   * session.
   */
  stepUp: AuthClient<TUser>['stepUp'];
  /**
   * The same step-up run against a passkey instead of a code. An account with
   * no passkey answers `no-passkeys`, which is the cue to fall back to
   * {@link UseAuthResult.stepUp}.
   */
  stepUpWithPasskey: AuthClient<TUser>['stepUpWithPasskey'];
  /**
   * The held token's `auth_time` in epoch seconds, or null. A step-up moves it
   * forward and re-renders the component; a plain refresh does not move it.
   */
  authTime: AuthClient<TUser>['authTime'];
  /** Whether `auth_time` is within the given number of seconds of now. */
  isRecentlyAuthenticated: AuthClient<TUser>['isRecentlyAuthenticated'];
  startOAuth: AuthClient<TUser>['startOAuth'];
  logout: AuthClient<TUser>['logout'];
  /**
   * Writes a user the caller already has into the store, with no round trip and
   * no token rotation.
   */
  setUser: AuthClient<TUser>['setUser'];
  /**
   * Re-reads the user through the client's `loadUser` hook, rotating no token. A
   * 401 ends the session the way a failed refresh does.
   */
  reloadUser: AuthClient<TUser>['reloadUser'];
  /**
   * Rotates the token and then re-reads the user, for a server side change a
   * token claim carries. Resolves to null without a request when no session is
   * held.
   */
  refreshSession: AuthClient<TUser>['refreshSession'];
  /** The in-memory access token, or null. Rarely needed in a component. */
  getAccessToken: () => string | null;
}

/** The `AuthClient` methods {@link useAuth} re-exposes, bound lazily. */
type AuthMethodName =
  | 'login'
  | 'completeTotp'
  | 'completeMfaWithPasskey'
  | 'signInWithPasskey'
  | 'registerPasskey'
  | 'listPasskeys'
  | 'renamePasskey'
  | 'deletePasskey'
  | 'listSessions'
  | 'revokeSession'
  | 'revokeOtherSessions'
  | 'requestEmailChange'
  | 'confirmEmailChange'
  | 'stepUp'
  | 'stepUpWithPasskey'
  | 'authTime'
  | 'isRecentlyAuthenticated'
  | 'startOAuth'
  | 'logout'
  | 'setUser'
  | 'reloadUser'
  | 'refreshSession'
  | 'getAccessToken';

/** The client methods {@link useAuth} re-exposes, typed to the client's user. */
type AuthMethods<TUser> = Pick<AuthClient<TUser>, AuthMethodName>;

/** The bound methods already handed out for each client. */
type BoundMethodCache<TUser> = WeakMap<
  AuthClient<TUser>,
  Partial<AuthMethods<TUser>>
>;

const untypedBoundMethods: BoundMethodCache<unknown> = new WeakMap();

/**
 * The bound methods already handed out for one client, created on first use.
 *
 * @param caches - The per-client caches of one context.
 * @param client - The auth client.
 * @returns The client's cache.
 */
function boundMethodsOf<TUser>(
  caches: BoundMethodCache<TUser>,
  client: AuthClient<TUser>
): Partial<AuthMethods<TUser>> {
  const existing = caches.get(client);
  if (existing !== undefined) {
    return existing;
  }
  const created: Partial<AuthMethods<TUser>> = {};
  caches.set(client, created);
  return created;
}

/**
 * Builds the {@link useAuth} result. Each method is a getter that binds on
 * first read and caches per client, so the functions stay referentially stable
 * for the client's lifetime and a client missing one only fails when that one
 * is read.
 *
 * @param client - The auth client.
 * @param state - Its current state.
 * @param cache - The client's bound method cache.
 * @returns The auth state and the bound client methods.
 */
function authResult<TUser>(
  client: AuthClient<TUser>,
  state: AuthState<TUser>,
  cache: Partial<AuthMethods<TUser>>
): UseAuthResult<TUser> {
  /**
   * The cached bound method, binding it on first read.
   *
   * @param name - The method name.
   * @param bind - Binds the method to the client.
   * @returns The bound method.
   * @throws TypeError when the client does not implement the method.
   */
  function bound<K extends AuthMethodName>(
    name: K,
    bind: () => AuthMethods<TUser>[K]
  ): AuthMethods<TUser>[K] {
    const cached = cache[name];
    if (cached !== undefined) {
      return cached;
    }
    if (typeof Reflect.get(client, name) !== 'function') {
      throw new TypeError(
        `useAuth: the auth client does not implement ${name}(). A test stub needs only the methods the component under test calls.`
      );
    }
    const method = bind();
    cache[name] = method;
    return method;
  }

  return {
    ...state,
    isAuthenticated:
      state.status === 'authenticated' ||
      (state.status === 'loading' && state.hasAccessToken),
    isLoading: !state.settled,
    isBusy: state.status === 'loading',
    get login() {
      return bound('login', () => client.login.bind(client));
    },
    get completeTotp() {
      return bound('completeTotp', () => client.completeTotp.bind(client));
    },
    get completeMfaWithPasskey() {
      return bound('completeMfaWithPasskey', () =>
        client.completeMfaWithPasskey.bind(client)
      );
    },
    get signInWithPasskey() {
      return bound('signInWithPasskey', () =>
        client.signInWithPasskey.bind(client)
      );
    },
    get registerPasskey() {
      return bound('registerPasskey', () =>
        client.registerPasskey.bind(client)
      );
    },
    get listPasskeys() {
      return bound('listPasskeys', () => client.listPasskeys.bind(client));
    },
    get renamePasskey() {
      return bound('renamePasskey', () => client.renamePasskey.bind(client));
    },
    get deletePasskey() {
      return bound('deletePasskey', () => client.deletePasskey.bind(client));
    },
    get listSessions() {
      return bound('listSessions', () => client.listSessions.bind(client));
    },
    get revokeSession() {
      return bound('revokeSession', () => client.revokeSession.bind(client));
    },
    get revokeOtherSessions() {
      return bound('revokeOtherSessions', () =>
        client.revokeOtherSessions.bind(client)
      );
    },
    get requestEmailChange() {
      return bound('requestEmailChange', () =>
        client.requestEmailChange.bind(client)
      );
    },
    get confirmEmailChange() {
      return bound('confirmEmailChange', () =>
        client.confirmEmailChange.bind(client)
      );
    },
    get stepUp() {
      return bound('stepUp', () => client.stepUp.bind(client));
    },
    get stepUpWithPasskey() {
      return bound('stepUpWithPasskey', () =>
        client.stepUpWithPasskey.bind(client)
      );
    },
    get authTime() {
      return bound('authTime', () => client.authTime.bind(client));
    },
    get isRecentlyAuthenticated() {
      return bound('isRecentlyAuthenticated', () =>
        client.isRecentlyAuthenticated.bind(client)
      );
    },
    get startOAuth() {
      return bound('startOAuth', () => client.startOAuth.bind(client));
    },
    get logout() {
      return bound('logout', () => client.logout.bind(client));
    },
    get setUser() {
      return bound('setUser', () => client.setUser.bind(client));
    },
    get reloadUser() {
      return bound('reloadUser', () => client.reloadUser.bind(client));
    },
    get refreshSession() {
      return bound('refreshSession', () => client.refreshSession.bind(client));
    },
    get getAccessToken() {
      return bound('getAccessToken', () => client.getAccessToken.bind(client));
    },
  };
}

/**
 * The auth state and bound methods of one client.
 *
 * @param client - The auth client.
 * @param caches - The per-client bound method caches of its context.
 * @returns The auth state and the bound client methods.
 */
function useAuthOf<TUser>(
  client: AuthClient<TUser>,
  caches: BoundMethodCache<TUser>
): UseAuthResult<TUser> {
  const state = useAuthStateOf(client);
  return useMemo(
    () => authResult(client, state, boundMethodsOf(caches, client)),
    [client, state, caches]
  );
}

/**
 * The hook application code uses. Each method is bound on first read and cached
 * per client, so the functions stay referentially stable for the client's
 * lifetime and a client missing one only fails when that one is read. The user
 * is untyped; a typed client goes through {@link createAuthContext}.
 *
 * @returns The auth state and the bound client methods.
 */
export function useAuth(): UseAuthResult<unknown> {
  return useAuthOf(useAuthClient(), untypedBoundMethods);
}

/**
 * An auth provider and hooks bound to one context typed to a user. The typed
 * provider also renders {@link AuthProvider}, so every untyped hook keeps
 * working beneath it.
 */
export interface TypedAuth<TUser> {
  /** Puts a client of this context's user in context. */
  AuthProvider: (props: AuthProviderProps<TUser>) => ReactNode;
  /** Returns this context's client. Throws outside its provider. */
  useAuthClient: () => AuthClient<TUser>;
  /** Subscribes to this context's auth state. */
  useAuthState: () => AuthState<TUser>;
  /** The auth state and bound methods, typed to this context's user. */
  useAuth: () => UseAuthResult<TUser>;
  /** The sign-in flow, run against this context's client. */
  useSignInFlow: (options?: SignInFlowOptions<TUser>) => SignInFlow;
}

/**
 * Creates an auth provider and hooks typed to a user. The typed provider takes
 * an `AuthClient<TUser>`, which only `createAuthClient` given a `parseUser` or
 * a `loadUser` produces, so the user is narrowed where it enters the client and
 * the hooks hand the client back without a cast.
 *
 * @example
 * ```tsx
 * const auth = createAuthContext<User>();
 * const client = createAuthClient({ baseUrl, parseUser: UserSchema });
 *
 * <auth.AuthProvider client={client}>...</auth.AuthProvider>;
 * const { user } = auth.useAuth();
 * ```
 * @returns The typed provider and hooks.
 */
export function createAuthContext<TUser>(): TypedAuth<TUser> {
  const context = createContext<AuthClient<TUser> | null>(null);
  const caches: BoundMethodCache<TUser> = new WeakMap();

  /**
   * Puts a typed client in context, beneath the untyped {@link AuthProvider}.
   *
   * @param props - The typed client, children and provider options.
   * @returns The provider element.
   */
  function TypedAuthProvider(props: AuthProviderProps<TUser>): ReactNode {
    return createElement(AuthProvider, {
      ...props,
      children: createElement(
        context.Provider,
        { value: props.client },
        props.children
      ),
    });
  }

  /**
   * Returns the typed client. Throws outside its provider.
   *
   * @returns The auth client.
   */
  function useTypedAuthClient(): AuthClient<TUser> {
    return useAuthClientFrom(context);
  }

  /**
   * Subscribes to the typed client's state.
   *
   * @returns The auth state.
   */
  function useTypedAuthState(): AuthState<TUser> {
    return useAuthStateOf(useTypedAuthClient());
  }

  /**
   * The typed auth state and bound methods.
   *
   * @returns The auth state and the bound client methods.
   */
  function useTypedAuth(): UseAuthResult<TUser> {
    return useAuthOf(useTypedAuthClient(), caches);
  }

  /**
   * The sign-in flow against the typed client.
   *
   * @param options - The flow options.
   * @returns The flow's state and callbacks.
   */
  function useTypedSignInFlow(options?: SignInFlowOptions<TUser>): SignInFlow {
    return useSignInFlowFor(useTypedAuthClient(), options);
  }

  return {
    AuthProvider: TypedAuthProvider,
    useAuthClient: useTypedAuthClient,
    useAuthState: useTypedAuthState,
    useAuth: useTypedAuth,
    useSignInFlow: useTypedSignInFlow,
  };
}

/** What {@link useOAuthCallback} is told, once, when the page was a callback landing. */
export type OAuthCallbackHandler = (
  result: OAuthCallbackResult
) => void | Promise<void>;

/**
 * Runs `onCallback` when the page was reached from an OAuth callback, then
 * strips the single-use parameters with `history.replaceState` so a reload or a
 * shared link cannot replay a live MFA ticket. A ref guards the read, since
 * StrictMode mounts effects twice, and holds the latest handler so a caller need
 * not memoise it. A no-op on every ordinary visit.
 *
 * @param onCallback - Called with the callback outcome.
 */
export function useOAuthCallback(onCallback: OAuthCallbackHandler): void {
  const handled = useRef(false);
  const handler = useRef(onCallback);
  handler.current = onCallback;

  useEffect(() => {
    if (handled.current) {
      return;
    }
    handled.current = true;
    const href = globalThis.location.href;
    const result = readOAuthCallback(href);
    if (result === null) {
      return;
    }
    globalThis.history.replaceState(null, '', stripOAuthParams(href));
    void handler.current(result);
  }, []);
}

/** What a browser and a deployment together allow on a sign-in page. */
export interface PasskeySignInSupport {
  /**
   * Whether to render the button at all. True only when the browser does
   * WebAuthn and the deployment answered that passwordless sign-in is on.
   */
  offered: boolean;
  /**
   * Whether to arm a conditional ceremony against the username field, which
   * puts a passkey in the browser's autofill dropdown.
   */
  conditional: boolean;
}

/** Options for {@link usePasskeySignInSupport}. */
export interface PasskeySignInSupportOptions {
  /**
   * Answers whether this deployment offers passwordless sign-in. Pass
   * `@webbpulse/discovery`'s `passkeyLoginAvailability`, bound to the identity
   * URL, so this package needs no knowledge of the discovery routes.
   */
  probe: () => Promise<'available' | 'unavailable' | 'unknown'>;
  /** Whether to ask at all. False answers no without a request. */
  enabled?: boolean;
}

/**
 * Whether to offer a passkey sign-in button, and whether the browser can put a
 * passkey in its autofill dropdown.
 *
 * The two questions are asked in order and conditional mediation only after the
 * deployment says yes, so a deployment with passwordless off costs one read and
 * no capability probe. Only an `available` answer offers the button: a route
 * that could not be read is not a deployment with the capability switched off.
 *
 * @param options - The discovery URL and fetch implementation.
 * @example
 * ```ts
 * const { offered, conditional } = usePasskeySignInSupport({
 *   probe: () => passkeyLoginAvailability(identityUrl(origin, PASSKEY_AVAILABILITY_PATH)),
 * });
 * ```
 * @returns The two support answers.
 */
export function usePasskeySignInSupport(
  options: PasskeySignInSupportOptions
): PasskeySignInSupport {
  const [support, setSupport] = useState<PasskeySignInSupport>({
    offered: false,
    conditional: false,
  });
  const probe = useRef(options.probe);
  probe.current = options.probe;
  const enabled = options.enabled !== false;

  useEffect(() => {
    if (!enabled || !passkeysSupported()) {
      setSupport({ offered: false, conditional: false });
      return;
    }
    let live = true;

    void (async () => {
      const availability = await probe.current();
      if (!live) {
        return;
      }
      if (availability !== 'available') {
        setSupport({ offered: false, conditional: false });
        return;
      }
      const conditional = await conditionalMediationAvailable();
      if (!live) {
        return;
      }
      setSupport({ offered: true, conditional });
    })();

    return () => {
      live = false;
    };
  }, [enabled]);

  return support;
}

/** What {@link useEmailVerificationLink} is showing. */
export type EmailVerificationLinkState =
  | { kind: 'confirming' }
  | { kind: 'confirmed' }
  | { kind: 'missing-token' }
  | { kind: 'refused'; reason: LinkRefused['reason']; message: string }
  | { kind: 'failed' };

/** Options for {@link useEmailVerificationLink}. */
export interface EmailVerificationLinkOptions {
  /** The client to confirm with. Null reports `failed` without a request. */
  client: AuthClient<unknown> | null;
  /**
   * The path the link lands on, so a token meant for another flow is not spent
   * here. Defaults to {@link VERIFY_EMAIL_PATH}.
   */
  expectedPath?: string;
  /** The URL to read the token from. Defaults to the current location. */
  url?: string;
  /**
   * Called once after a confirmed address. Call `client.refreshSession()` here on
   * a backend whose token carries `email_verified`, since `reloadUser` leaves the
   * old claim in the token.
   */
  onConfirmed?: () => void | Promise<void>;
}

/**
 * Spends a mailed verification token exactly once on mount and reports the
 * outcome, leaving every sentence to the caller.
 *
 * The token is single use, so a ref guards the effect against the double
 * invocation StrictMode performs in development: without it a valid link is
 * spent by the first call and the second reports it as already used. A thrown
 * request reports `failed` rather than rejecting, since a landing page has
 * nowhere to catch.
 *
 * @param options - The token and how to spend it.
 * @example
 * ```tsx
 * const state = useEmailVerificationLink({
 *   client,
 *   onConfirmed: async () => {
 *     await client?.refreshSession();
 *   },
 * });
 * if (state.kind === 'refused') return <Alert message={state.message} />;
 * ```
 * @returns The verification state.
 */
export function useEmailVerificationLink(
  options: EmailVerificationLinkOptions
): EmailVerificationLinkState {
  const [state, setState] = useState<EmailVerificationLinkState>({
    kind: 'confirming',
  });
  const spent = useRef(false);
  const latest = useRef(options);
  latest.current = options;

  useEffect(() => {
    if (spent.current) {
      return;
    }
    spent.current = true;

    const { client, expectedPath, url, onConfirmed } = latest.current;
    if (client === null) {
      setState({ kind: 'failed' });
      return;
    }
    const token = readLinkToken({
      expectedPath: expectedPath ?? VERIFY_EMAIL_PATH,
      ...(url === undefined ? {} : { url }),
    });
    if (token === null) {
      setState({ kind: 'missing-token' });
      return;
    }

    void (async () => {
      try {
        const outcome = await client.confirmEmailVerification({ token });
        if (outcome.ok) {
          setState({ kind: 'confirmed' });
          await onConfirmed?.();
          return;
        }
        setState({
          kind: 'refused',
          reason: outcome.reason,
          message: outcome.message,
        });
      } catch {
        setState({ kind: 'failed' });
      }
    })();
  }, []);

  return state;
}

/** How often {@link useEmailVerificationWatch} checks by default. */
export const EMAIL_VERIFICATION_WATCH_INTERVAL_MS = 30_000;

/** Options for {@link useEmailVerificationWatch}. */
export interface EmailVerificationWatchOptions {
  /** The client whose session to refresh. Null watches nothing. */
  client: AuthClient<unknown> | null;
  /**
   * Whether the server now says the address is confirmed, read from the product's
   * own profile route. A rejection counts as not yet.
   */
  isVerified: () => Promise<boolean>;
  /** False stops the watch. Defaults to true. */
  enabled?: boolean;
  /** Milliseconds between timed checks. */
  intervalMs?: number;
}

/**
 * Picks up an address confirmed on another device or in another tab. It checks on
 * an interval and when the page regains focus or visibility, skips a hidden page
 * and an overlapping check, and calls `client.refreshSession` once `isVerified`
 * resolves true. A failed check waits for the next one. Nothing runs on mount.
 *
 * @param options - How to check and what to call once the address is confirmed.
 * @example
 * ```tsx
 * useEmailVerificationWatch({
 *   client,
 *   enabled: user?.email_verified === false,
 *   isVerified: async () => (await fetchProfile()).email_verified === true,
 * });
 * ```
 */
export function useEmailVerificationWatch(
  options: EmailVerificationWatchOptions
): void {
  const {
    client,
    enabled = true,
    intervalMs = EMAIL_VERIFICATION_WATCH_INTERVAL_MS,
  } = options;
  const latest = useRef(options);
  latest.current = options;

  useEffect(() => {
    if (client === null || !enabled) {
      return undefined;
    }
    let checking = false;

    const check = async (): Promise<void> => {
      if (checking || document.visibilityState !== 'visible') {
        return;
      }
      checking = true;
      try {
        if (await latest.current.isVerified()) {
          await client.refreshSession();
        }
      } finally {
        checking = false;
      }
    };
    const run = (): void => {
      check().catch(() => undefined);
    };

    const timer = window.setInterval(run, intervalMs);
    window.addEventListener('focus', run);
    document.addEventListener('visibilitychange', run);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', run);
      document.removeEventListener('visibilitychange', run);
    };
  }, [client, enabled, intervalMs]);
}

/** How long {@link useEmailVerificationResend} waits between sends by default. */
export const EMAIL_VERIFICATION_RESEND_COOLDOWN_SECONDS = 60;

/** Options for {@link useEmailVerificationResend}. */
export interface EmailVerificationResendOptions {
  /** The client to send with. Null makes `send` resolve null without a request. */
  client: AuthClient<unknown> | null;
  /** Seconds to wait after an accepted send. */
  cooldownSeconds?: number;
}

/** What {@link useEmailVerificationResend} returns. */
export interface EmailVerificationResend {
  /**
   * Requests another link and starts the cooldown when it is accepted. Resolves
   * null without a request while one is in flight or the cooldown runs. A network
   * failure rejects.
   */
  send: (email: string) => Promise<EmailRequestOutcome | null>;
  /** Whether a request is in flight. */
  sending: boolean;
  /** Seconds left in the cooldown, zero when a send is allowed. */
  remaining: number;
}

/**
 * A resend control's mechanics without its copy: the request, the in-flight guard
 * and the countdown. `send` is stable across renders.
 *
 * @param options - The address, the request and the countdown length.
 * @example
 * ```tsx
 * const { send, sending, remaining } = useEmailVerificationResend({ client });
 * <button disabled={sending || remaining > 0} onClick={() => void send(email)} />
 * ```
 * @returns The resend state and its `send` control.
 */
export function useEmailVerificationResend(
  options: EmailVerificationResendOptions
): EmailVerificationResend {
  const [sending, setSending] = useState(false);
  const [remaining, setRemaining] = useState(0);
  const inFlight = useRef(false);
  const remainingNow = useRef(0);
  remainingNow.current = remaining;
  const latest = useRef(options);
  latest.current = options;

  useEffect(() => {
    if (remaining <= 0) {
      return undefined;
    }
    const timer = window.setTimeout(() => {
      setRemaining((seconds) => seconds - 1);
    }, 1000);
    return () => {
      window.clearTimeout(timer);
    };
  }, [remaining]);

  const send = useCallback(
    async (email: string): Promise<EmailRequestOutcome | null> => {
      const { client, cooldownSeconds } = latest.current;
      if (client === null || inFlight.current || remainingNow.current > 0) {
        return null;
      }
      inFlight.current = true;
      setSending(true);
      try {
        const outcome = await client.requestEmailVerification({ email });
        if (outcome.ok) {
          const seconds =
            cooldownSeconds ?? EMAIL_VERIFICATION_RESEND_COOLDOWN_SECONDS;
          remainingNow.current = seconds;
          setRemaining(seconds);
        }
        return outcome;
      } finally {
        inFlight.current = false;
        setSending(false);
      }
    },
    []
  );

  return { send, sending, remaining };
}

/**
 * The token waiter a polled query takes. Structural rather than an import of
 * `AuthTokenProvider`, so the shape stays the contract and neither package has
 * to widen its dependencies for it.
 */
export interface QueryAuth {
  /** Resolves once the first refresh of the page load has settled. */
  waitForToken(): Promise<string | null>;
}

/**
 * The `auth` option for `usePolledQuery`, bound to the client from context.
 *
 * Without it every adopter writes the same adapter, and the one that forgets
 * ships a query that mounts during boot, goes out anonymous and renders a 401.
 * The result is referentially stable for the client's lifetime, so passing it
 * straight into a query's options does not restart the poll on every render.
 *
 * @example
 * ```ts
 * const auth = useQueryAuth();
 * const { data } = usePolledQuery(
 *   ({ signal }) => listJobs(signal),
 *   { queryKey: 'jobs', auth }
 * );
 * ```
 * @returns The auth option.
 */
export function useQueryAuth(): QueryAuth {
  const client = useAuthClient();
  return useMemo(
    () => ({ waitForToken: () => client.waitForToken() }),
    [client]
  );
}

/** What {@link usePasskeySignInButton} is showing and offers to run. */
export interface PasskeySignInButton {
  /**
   * Whether to render the control at all. False when there is no client, the
   * browser does no WebAuthn, or the deployment has passwordless sign-in off.
   */
  offered: boolean;
  /** True while a click-driven ceremony is outstanding. Gate the label on it. */
  busy: boolean;
  /** Whether the browser can put a passkey in its autofill dropdown. */
  conditional: boolean;
  /**
   * Runs an `optional` ceremony, reporting every outcome but a cancellation and
   * a browser that will not run it. Never rejects: a thrown ceremony clears
   * `busy` and reports nothing, so a click handler that does not await it leaks
   * no unhandled rejection.
   */
  signIn: () => Promise<void>;
}

/** Options for {@link usePasskeySignInButton}. */
export interface PasskeySignInButtonOptions {
  /** The client to run the ceremony on. Null answers `offered: false`. */
  client: Pick<AuthClient<never>, 'signInWithPasskey'> | null;
  /**
   * Answers whether this deployment offers passwordless sign-in. Pass
   * `@webbpulse/discovery`'s `passkeyLoginAvailability`, bound to the identity
   * URL. Read through a ref, so it need not be memoised.
   */
  probe: () => Promise<'available' | 'unavailable' | 'unknown'>;
  /**
   * The address already in the form, so a known user skips the chooser. Blank
   * or omitted runs the discoverable flow.
   */
  email?: string;
  /**
   * Called for every outcome except a cancellation or a browser that will not
   * run the ceremony, both silent because neither is a failure to report.
   */
  onResult: (result: PasskeySignInOutcome) => void | Promise<void>;
  /**
   * Called when the ceremony itself throws, which the client reserves for a
   * network failure or a server error it could not turn into an outcome.
   * Omitted, `signIn` rejects with that error, so nothing is swallowed.
   */
  onError?: (error: unknown) => void;
  /**
   * Whether to arm conditional mediation on mount. Defaults to true; pass false
   * in a test, where an autofill ceremony has nothing to talk to.
   */
  conditional?: boolean;
  /**
   * Whether to offer passkeys at all. Defaults to true. Pass false on a host
   * that must not offer them, such as a desktop shell, so the page can keep
   * calling the hook unconditionally: it then reports `offered: false`, asks
   * the probe nothing, arms no conditional ceremony, and `signIn` resolves
   * without starting one. Turning it back on behaves like a fresh mount.
   */
  enabled?: boolean;
}

/**
 * The passkey sign-in button, headless: whether to draw it, whether a ceremony
 * is running, and the click handler. No markup, so a product keeps its own.
 *
 * Conditional mediation is armed in an effect once the deployment and the
 * browser both say yes, and torn down through an `AbortController` on cleanup,
 * so a ceremony does not outlive the page that started it. A click aborts the
 * armed autofill request before starting its own, since a browser refuses a
 * second request while one is pending, and arms it again afterwards unless the
 * click signed the person in. The autofill result is
 * dropped when the signal aborted, since a torn-down ceremony reports a
 * cancellation the caller never asked for. A browser that accepts the autofill
 * probe and then refuses the request answers `unsupported`, which is dropped
 * for the same reason. `onResult` is read through a ref, so a handler redefined
 * on every render does not restart the ceremony.
 *
 * @param options - The sign-in options and callbacks.
 * @example
 * ```tsx
 * const button = usePasskeySignInButton({ client, probe, email, onResult });
 * if (!button.offered) return null;
 * return (
 *   <Button onClick={() => void button.signIn()} disabled={button.busy}>
 *     {button.busy ? 'Waiting for your passkey' : 'Sign in with a passkey'}
 *   </Button>
 * );
 * ```
 * @returns The button state and click handler.
 */
export function usePasskeySignInButton(
  options: PasskeySignInButtonOptions
): PasskeySignInButton {
  const { email, conditional = true, enabled = true } = options;
  const client = enabled ? options.client : null;
  const [busy, setBusy] = useState(false);

  const handler = useRef(options.onResult);
  handler.current = options.onResult;
  const errorHandler = useRef(options.onError);
  errorHandler.current = options.onError;

  const probe = useRef(options.probe);
  probe.current = options.probe;

  const stableProbe = useCallback(() => probe.current(), []);
  const support = usePasskeySignInSupport({
    probe: stableProbe,
    enabled: client !== null,
  });

  const armed = conditional && support.conditional && client !== null;
  const autofill = useRef<AbortController | null>(null);
  const [armings, setArmings] = useState(0);

  useEffect(() => {
    if (!armed || client === null) return;
    const controller = new AbortController();
    autofill.current = controller;

    void client
      .signInWithPasskey({
        mediation: 'conditional',
        signal: controller.signal,
      })
      .then((result) => {
        if (controller.signal.aborted) return;
        if (!result.ok) return;
        void handler.current(result);
      })
      .catch(() => undefined);

    return () => {
      controller.abort();
      if (autofill.current === controller) autofill.current = null;
    };
  }, [armed, client, armings]);

  const signIn = useCallback(async (): Promise<void> => {
    if (client === null) return;
    const pending = autofill.current;
    autofill.current = null;
    pending?.abort();
    setBusy(true);
    let signedIn = false;
    try {
      const trimmed = email?.trim() ?? '';
      const result = await client.signInWithPasskey(
        trimmed === ''
          ? { mediation: 'optional' }
          : { email: trimmed, mediation: 'optional' }
      );
      if (
        !result.ok &&
        (result.reason === 'cancelled' || result.reason === 'unsupported')
      ) {
        return;
      }
      signedIn = result.ok && result.kind === 'signed-in';
      await handler.current(result);
    } catch (error) {
      if (errorHandler.current === undefined) throw error;
      errorHandler.current(error);
    } finally {
      setBusy(false);
      if (pending !== null && !signedIn) setArmings((count) => count + 1);
    }
  }, [client, email]);

  return {
    offered: client !== null && support.offered,
    busy,
    conditional: support.conditional,
    signIn,
  };
}

/** One provider's button, as {@link useOAuthProviderLinks} reports it. */
export interface OAuthProviderLink {
  /** The provider id, `google` or `github` in the baseline. Use as the key. */
  id: string;
  /** The name to show a user, as the deployment reported it. */
  displayName: string;
  /**
   * Where the anchor points. A real navigation, because the start route
   * redirects to a host that sends no CORS headers.
   */
  href: string;
}

/** Options for {@link useOAuthProviderLinks}. */
export interface OAuthProviderLinksOptions {
  /** The client that builds the start URLs. Null answers an empty list. */
  client: Pick<AuthClient<never>, 'oauthStartUrl'> | null;
  /** The providers the deployment reported, from `useOAuthProviders`. */
  providers: readonly { id: string; displayName: string }[];
  /** Where to land after the callback, as a path on this frontend. */
  returnTo?: string;
}

/**
 * The "Continue with X" links, one per provider the deployment offers, with the
 * start URL already built. State only, so a product keeps its own anchors,
 * icons and copy.
 *
 * An empty array is the one signal a caller needs to render nothing: no client
 * and no providers both reduce to it.
 *
 * @param options - The discovery URL and start options.
 * @example
 * ```tsx
 * const providers = useOAuthProviders({ identityOrigin });
 * const links = useOAuthProviderLinks({ client, providers, returnTo });
 * return links.map((link) => (
 *   <a key={link.id} href={link.href}>Continue with {link.displayName}</a>
 * ));
 * ```
 * @returns The provider links.
 */
export function useOAuthProviderLinks(
  options: OAuthProviderLinksOptions
): OAuthProviderLink[] {
  const { client, providers, returnTo } = options;

  return useMemo(() => {
    if (client === null) return [];
    return providers.map((provider) => ({
      id: provider.id,
      displayName: provider.displayName,
      href: client.oauthStartUrl(
        provider.id,
        returnTo === undefined ? {} : { returnTo }
      ),
    }));
  }, [client, providers, returnTo]);
}

/** The prefix every {@link useDismissedUntilSignIn} key is stored under. */
export const DISMISSAL_STORAGE_PREFIX = 'webbpulse.dismissed.';

/**
 * Which side of a sign-in a dismissal was made on: `'in'` during a session,
 * `'out'` while signed out. A dismissal lapses when the session crosses to the
 * other side, which is what lets one made while signed out survive a reload yet
 * still lapse on the next sign-in, and one made while signed in lapse on the
 * sign-out that precedes the next sign-in.
 */
type DismissalSide = 'in' | 'out';

const memoryDismissals = new Map<string, DismissalSide>();

/**
 * The tab's session storage, or null where reading the property itself throws,
 * as it does with site data blocked or in a sandboxed frame.
 *
 * @returns The storage, or null.
 */
function tabStorage(): Storage | null {
  try {
    return globalThis.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Narrows a stored value to a side, treating anything else as no dismissal.
 *
 * @param value - The stored value.
 * @returns The side, or null.
 */
function asSide(value: string | null | undefined): DismissalSide | null {
  return value === 'in' || value === 'out' ? value : null;
}

/**
 * The side stored for a key or, where storage refused the write, the in-memory
 * fallback that keeps a dismissal for the page's lifetime in a privacy mode
 * rather than failing the render.
 *
 * @param storageKey - The storage key.
 * @returns The side, or null.
 */
function readDismissal(storageKey: string): DismissalSide | null {
  try {
    const stored = asSide(tabStorage()?.getItem(storageKey));
    if (stored !== null) {
      return stored;
    }
  } catch {
    return memoryDismissals.get(storageKey) ?? null;
  }
  return memoryDismissals.get(storageKey) ?? null;
}

/**
 * Records a side in storage, falling back to memory when storage is missing or
 * throws, or clears the key from both when `side` is null.
 *
 * @param storageKey - The storage key.
 * @param side - The side to record, or null to clear.
 */
function writeDismissal(storageKey: string, side: DismissalSide | null): void {
  memoryDismissals.delete(storageKey);
  try {
    const storage = tabStorage();
    if (storage === null) {
      if (side !== null) {
        memoryDismissals.set(storageKey, side);
      }
      return;
    }
    if (side === null) {
      storage.removeItem(storageKey);
    } else {
      storage.setItem(storageKey, side);
    }
  } catch {
    if (side !== null) {
      memoryDismissals.set(storageKey, side);
    }
  }
}

/** What {@link useDismissedUntilSignIn} returns. */
export interface DismissedUntilSignIn {
  /** Whether the notice is currently dismissed. */
  dismissed: boolean;
  /** Hides the notice until the session next crosses a sign-in or sign-out. */
  dismiss: () => void;
}

/**
 * A dismissal that lasts until the next sign-in, for a notice such as an "in
 * development" banner that should greet every new session without nagging on
 * each page load inside one.
 *
 * The flag lives in session storage under {@link DISMISSAL_STORAGE_PREFIX} plus
 * `key`, so it is per tab: a reload keeps it and a new tab starts without it. It
 * records whether it was made signed in or signed out, and lapses when the
 * session settles on the other side. A dismissal made in a session lapses on the
 * sign-out or expiry that ends it, including one found on the first settle of a
 * page load, so the next sign-in shows the notice again. A dismissal made while
 * signed out sticks across reloads and lapses on the next sign-in. Nothing lapses
 * while the session is still unknown or during a token refresh on a live
 * session, and the lapse is derived during render, so the notice never flashes.
 * Storage that throws falls back to memory for the page's lifetime. Headless:
 * the application draws the notice.
 *
 * @param key - The storage key for the dismissal.
 * @example
 * ```tsx
 * const { dismissed, dismiss } = useDismissedUntilSignIn('dev-banner');
 * if (dismissed) return null;
 * return <Banner onClose={dismiss} />;
 * ```
 * @returns The dismissal state and its control.
 */
export function useDismissedUntilSignIn(key: string): DismissedUntilSignIn {
  const storageKey = `${DISMISSAL_STORAGE_PREFIX}${key}`;
  const state = useAuthState();
  const signedIn =
    state.status === 'authenticated' ||
    (state.status === 'loading' && state.hasAccessToken);
  const side: DismissalSide | null = signedIn
    ? 'in'
    : state.settled
      ? 'out'
      : null;
  const [stored, setStored] = useState(() => ({
    storageKey,
    side: readDismissal(storageKey),
  }));
  const dismissedSide =
    stored.storageKey === storageKey ? stored.side : readDismissal(storageKey);
  const lapsed =
    dismissedSide !== null && side !== null && dismissedSide !== side;

  useEffect(() => {
    if (!lapsed) {
      return;
    }
    writeDismissal(storageKey, null);
    setStored({ storageKey, side: null });
  }, [lapsed, storageKey]);

  const dismiss = useCallback(() => {
    const at: DismissalSide = side ?? 'in';
    writeDismissal(storageKey, at);
    setStored({ storageKey, side: at });
  }, [side, storageKey]);

  return { dismissed: dismissedSide !== null && !lapsed, dismiss };
}

/**
 * The step-up gate for the {@link AuthClient} in context. Wrap a sensitive call
 * with `withStepUp`; when the server answers `STEP_UP_REQUIRED`, `open` turns
 * true, the product renders its own prompt and calls `submit`, and the original
 * call replays once and resolves its caller. `cancel` rejects it with a
 * `StepUpCancelledError`, as does unmounting with the prompt open.
 *
 * It composes with `useMutationWithRefetch` from `@webbpulse/api-client/react`
 * by wrapping the write, which stays `isMutating` while the prompt is open.
 *
 * @param options - The reactive step-up options.
 * @example
 * ```tsx
 * const stepUp = useStepUp();
 * const { mutate } = useMutationWithRefetch(
 *   stepUp.withStepUp((id: string) => api.delete(`/workspaces/${id}`)),
 *   'workspaces'
 * );
 *
 * {stepUp.open && (
 *   <ConfirmPasswordDialog
 *     error={stepUp.error?.message}
 *     busy={stepUp.pending}
 *     onSubmit={(password) => stepUp.submit({ password })}
 *     onCancel={stepUp.cancel}
 *   />
 * )}
 * ```
 * @returns The step-up gate.
 */
export function useStepUp(options?: ReactiveStepUpOptions): StepUpGate;
/**
 * The proactive step-up for the {@link AuthClient} in context: a fresh proof
 * of identity asked for before a sensitive call, for a server that records a
 * step-up rather than refusing a call without one. Try `prove({ passkey: true })`
 * first; when `stage` moves to `code`, ask for a code or password and call
 * `prove` with it. `skip` carries on for an account with no second factor, and
 * a `rate-limited` code holds `locked` with the wait in `lockedFor`. The mode
 * is fixed for the component's lifetime.
 *
 * @param options - The proactive step-up options.
 * @example
 * ```tsx
 * const stepUp = useStepUp({ mode: 'proactive' });
 *
 * <DeleteDialog
 *   stage={stepUp.stage}
 *   error={stepUp.error?.message}
 *   busy={stepUp.pending}
 *   locked={stepUp.locked}
 *   onPasskey={() => stepUp.prove({ passkey: true })}
 *   onCode={(code) => stepUp.prove({ code })}
 *   onSkip={stepUp.skip}
 *   onClose={stepUp.reset}
 * />
 * ```
 * @returns The proactive step-up gate.
 */
export function useStepUp(options: ProactiveStepUpOptions): ProactiveStepUp;
export function useStepUp(
  options: ReactiveStepUpOptions | ProactiveStepUpOptions = {}
): StepUpGate | ProactiveStepUp {
  const client = useAuthClient();
  const gate = useStepUpGate(client);
  const proactive = useProactiveStepUpGate(
    client,
    options.mode === 'proactive' ? options : {}
  );
  return options.mode === 'proactive' ? proactive : gate;
}

/**
 * The sign-in form's state machine, headless: a password, then whichever
 * second factor the account lists, then done. The product keeps its own markup
 * and maps `error`, an identity error code, to its own copy.
 *
 * A TOTP code and a recovery code both go through `submitCode`. An expired or
 * spent MFA ticket returns the flow to `credentials` with `MFA_TICKET_INVALID`,
 * whichever factor found it. A dismissed passkey prompt is not an error. A
 * challenge from another path, such as a passwordless passkey or an OAuth
 * callback answering `mfa-required`, continues through `beginSecondFactor`.
 *
 * It signs in through the nearest `AuthProvider`'s client and hands `onDone`
 * an untyped user. For a typed user, use the `useSignInFlow` that
 * {@link createAuthContext} returns, which runs the same machine against that
 * context's client. To sign in through some other client, put it in its own
 * provider around the form; the machine is not exported bound to a bare
 * client, so the provider stays the one place a client enters React.
 *
 * @param options - The completion callback.
 * @example
 * ```tsx
 * const flow = useSignInFlow({ onDone: () => navigate('/') });
 * if (flow.stage.kind === 'second-factor') {
 *   return (
 *     <SecondFactorForm
 *       factors={flow.stage.factors}
 *       busy={flow.busy}
 *       error={flow.error === null ? flow.message : copyFor(flow.error)}
 *       onCode={(code) => void flow.submitCode(code)}
 *       onPasskey={() => void flow.submitPasskey()}
 *       onBack={flow.restart}
 *     />
 *   );
 * }
 * ```
 * @returns The flow's state and callbacks.
 * @throws Error when called outside an `AuthProvider`.
 */
export function useSignInFlow(
  options?: SignInFlowOptions<unknown>
): SignInFlow {
  return useSignInFlowFor(useAuthClient(), options);
}
