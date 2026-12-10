import {
  ApiError,
  nullableParser,
  parseResponse,
  type ApiClient,
  type ResponseParser,
} from '@webbpulse/api-client';

/**
 * Session state. `status` is one field rather than separate booleans, so an
 * impossible pair cannot be expressed and `'unknown'` prevents a flash of
 * signed out UI before the first check resolves.
 *
 * @deprecated Use `AuthState['status']` instead. Removed in the next major.
 */
export type SessionStatus =
  'unknown' | 'loading' | 'authenticated' | 'anonymous';

/**
 * Immutable snapshot of the session.
 *
 * @deprecated Use `AuthState` instead. Removed in the next major.
 */
export interface SessionState<TUser> {
  status: SessionStatus;
  user: TUser | null;
  /** Last error from a session operation, cleared on the next success. */
  error: Error | null;
  /**
   * Whether the session has ever been known. False only from construction until
   * the first settled answer, `'authenticated'` or `'anonymous'`. It never
   * returns to false, so a later `'loading'` is in-flight work rather than an
   * unknown session, and a route guard can gate on this instead of on `status`.
   */
  settled: boolean;
  /**
   * Whether a user was held when the current call started. It survives the
   * `'loading'` status a call passes through, so a guard is not told the session
   * is gone for the duration of a refresh that is about to succeed.
   */
  hadUser: boolean;
}

/**
 * How a session is carried. Cookie only: a bearer token in `localStorage` is
 * readable by any script on the page, so `AuthClient` holds one in memory
 * instead. Kept as a one-member union so a removed mode names itself.
 *
 * @deprecated Removed in the next major with {@link SessionManager}.
 */
export type SessionMode = 'cookie';

/**
 * Construction options for a {@link SessionManager}.
 *
 * @deprecated Use `AuthClientOptions` instead. Removed in the next major.
 */
export interface SessionManagerOptions<TUser, TCredentials> {
  /** Client used for every session call. */
  client: ApiClient;
  /** Always `'cookie'`. See {@link SessionMode}. */
  mode: SessionMode;
  /** Path returning the signed in user. Defaults to `/users/me`. */
  currentUserPath?: string;
  /**
   * Narrows the signed in user, a zod or valibot schema or any function from
   * `unknown` to the user. Pass `(value) => value` to keep the user untyped.
   */
  parseUser: ResponseParser<TUser>;
  /** Path accepting credentials. Defaults to `/auth/token`. */
  loginPath?: string;
  /** Path ending the session. Defaults to `/auth/logout`. */
  logoutPath?: string;
  /**
   * Encodes credentials for the login request. Defaults to JSON; return
   * `URLSearchParams` for a form encoded endpoint such as an OAuth2 password
   * flow.
   */
  encodeCredentials?: (credentials: TCredentials) => unknown;
  /**
   * Reports whether a login response completed the session. Return `false`
   * when a second factor is still needed, so the state stays anonymous and the
   * caller drives the next leg from `raw`.
   */
  isLoginComplete?: (response: unknown) => boolean;
  /**
   * Pulls the user out of a login response, or returns `null` to make the
   * manager fetch the current user separately.
   */
  extractUser?: (response: unknown) => TUser | null;
}

/**
 * Result of a login attempt.
 *
 * @deprecated Use `AuthClient`'s sign-in outcomes instead. Removed in the next
 * major.
 */
export interface LoginResult<TUser> {
  user: TUser | null;
  /** The raw login response, for flows this package does not model, such as 2FA. */
  raw: unknown;
}

let warned = false;

/**
 * Warns once per page that this class is going away. Once rather than per
 * instance, so a page constructing several does not flood the console.
 */
function warnDeprecated(): void {
  if (warned) {
    return;
  }
  warned = true;
  globalThis.console?.warn(
    '[@webbpulse/auth] SessionManager is deprecated and will be removed in the next major. Use AuthClient instead.'
  );
}

/**
 * Reads `user` off a response body, the default for a backend that embeds the
 * user.
 *
 * @param response - The response body.
 * @param parseUser - Narrows the embedded user.
 * @returns The user, or null when the body carries none.
 * @throws ApiResponseValidationError when the embedded user does not parse.
 */
function defaultExtractUser<TUser>(
  response: unknown,
  parseUser: ResponseParser<TUser>
): TUser | null {
  const user =
    typeof response === 'object' && response !== null && 'user' in response
      ? response.user
      : null;
  return parseResponse(nullableParser(parseUser), user);
}

/**
 * Framework free session manager. Holds the state, exposes the flows as async
 * methods, and notifies subscribers on every change; the React entry point is a
 * thin binding over it.
 *
 * @deprecated Use `AuthClient`, which models the same session plus passkeys,
 * OAuth, TOTP and the email flows, and reports refusals as outcomes rather than
 * throwing. Removed in the next major.
 */
export class SessionManager<TUser = unknown, TCredentials = unknown> {
  private readonly options: SessionManagerOptions<TUser, TCredentials>;
  private readonly listeners = new Set<() => void>();
  private state: SessionState<TUser> = {
    status: 'unknown',
    user: null,
    error: null,
    settled: false,
    hadUser: false,
  };
  /** De-duplicates concurrent refreshes, so a burst of mounts makes one call. */
  private inFlight: Promise<TUser | null> | null = null;

  constructor(options: SessionManagerOptions<TUser, TCredentials>) {
    this.options = options;
    warnDeprecated();
  }

  /**
   * Current snapshot.
   *
   * @returns The current state.
   */
  getState(): SessionState<TUser> {
    return this.state;
  }

  /**
   * Subscribes to changes. Returns the unsubscribe function.
   *
   * @param listener - Called with the new state on each change.
   * @returns A function that removes the listener.
   */
  subscribe(listener: (state: SessionState<TUser>) => void): () => void {
    const notify = (): void => {
      listener(this.state);
    };
    this.listeners.add(notify);
    return () => {
      this.listeners.delete(notify);
    };
  }

  /**
   * Applies a patch and latches `settled` the first time the status reaches a
   * settled answer. Latching here rather than at each call site means every path
   * that can answer the session question sets it exactly once.
   *
   * @param patch - The fields to change.
   */
  private setState(patch: Partial<SessionState<TUser>>): void {
    const next = { ...this.state, ...patch };
    if (
      !next.settled &&
      (next.status === 'authenticated' || next.status === 'anonymous')
    ) {
      next.settled = true;
    }
    if (next.status !== 'loading') {
      next.hadUser = next.user !== null;
    }
    this.state = next;
    for (const notify of this.listeners) {
      notify();
    }
  }

  /**
   * Fetches the current user and updates the state. A 401 means nobody is
   * signed in, so it resolves to `null` as `'anonymous'` rather than an error.
   *
   * @returns The user, or null.
   */
  async refresh(): Promise<TUser | null> {
    if (this.inFlight !== null) {
      return this.inFlight;
    }
    this.setState({ status: 'loading', error: null });

    const run = async (): Promise<TUser | null> => {
      try {
        const response = await this.options.client.get(
          this.options.currentUserPath ?? '/users/me',
          { parse: this.options.parseUser }
        );
        this.setState({
          status: 'authenticated',
          user: response.data,
          error: null,
        });
        return response.data;
      } catch (error) {
        if (error instanceof ApiError && error.isUnauthorized) {
          this.setState({ status: 'anonymous', user: null, error: null });
          return null;
        }
        this.setState({
          status: 'anonymous',
          user: null,
          error: error instanceof Error ? error : new Error(String(error)),
        });
        return null;
      } finally {
        this.inFlight = null;
      }
    };

    this.inFlight = run();
    return this.inFlight;
  }

  /**
   * Signs in, resolving the user from the login response or with a follow up
   * call when the API does not embed it. Errors propagate so the form that
   * triggered the login can show them.
   *
   * @param credentials - The login credentials.
   * @returns The login result.
   */
  async login(credentials: TCredentials): Promise<LoginResult<TUser>> {
    this.setState({ status: 'loading', error: null });
    try {
      const encode =
        this.options.encodeCredentials ?? ((value: TCredentials) => value);
      const response = await this.options.client.post(
        this.options.loginPath ?? '/auth/token',
        encode(credentials)
      );

      const isComplete = this.options.isLoginComplete ?? (() => true);
      const complete = isComplete(response.data);

      let user =
        this.options.extractUser === undefined
          ? defaultExtractUser(response.data, this.options.parseUser)
          : this.options.extractUser(response.data);
      if (user === null && complete) {
        user = await this.refresh();
      }

      if (user === null) {
        this.setState({ status: 'anonymous', user: null, error: null });
      } else {
        this.setState({ status: 'authenticated', user, error: null });
      }
      return { user, raw: response.data };
    } catch (error) {
      const asError = error instanceof Error ? error : new Error(String(error));
      this.setState({ status: 'anonymous', user: null, error: asError });
      throw asError;
    }
  }

  /**
   * Signs out, clearing local state whether or not the server call succeeds so
   * a network failure cannot strand the user in a session the UI believes in.
   */
  async logout(): Promise<void> {
    this.setState({ status: 'loading', error: null });
    try {
      await this.options.client
        .post(this.options.logoutPath ?? '/auth/logout')
        .catch(() => undefined);
    } finally {
      this.setState({ status: 'anonymous', user: null, error: null });
    }
  }

  /**
   * Sets the user directly, for a flow that authenticated out of band.
   *
   * @param user - The user, or null to sign out locally.
   */
  setUser(user: TUser | null): void {
    this.setState({
      status: user === null ? 'anonymous' : 'authenticated',
      user,
      error: null,
    });
  }
}
