/**
 * The signed-in and signed-out route guards for applications on
 * `react-router-dom` 7, with the return path and the identity hand-off decided
 * in one place. The hooks answer a {@link GuardDecision}; the components act on
 * it, so each application only supplies its own spinner and shell.
 */

import {
  createElement,
  useEffect,
  useMemo,
  useRef,
  type ReactElement,
  type ReactNode,
} from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';

import { currentLocation, readField } from './guards.js';
import { useAuth } from './react.js';
import {
  identityReturnUrl,
  isSafeReturnPath,
  safeReturnPath,
} from './return-path.js';

/** The query parameter that carries a return destination. */
export const RETURN_TO_PARAM = 'returnTo';

/** The `prompt` value that asks for a fresh sign-in over a live session. */
export const FRESH_LOGIN_PROMPT = 'login';

/** The parts of a location a return destination is built from. */
export interface ReturnLocation {
  /** The pathname, such as `/projects/42`. */
  pathname: string;
  /** The query string with its leading `?`, or empty. */
  search?: string;
  /** The fragment with its leading `#`, or empty. */
  hash?: string;
}

/** The router state the signed-in guard hands the sign-in page. */
export interface ReturnState {
  /** Where the visitor was headed before being sent to sign in. */
  from: ReturnLocation;
}

/** What a route guard has decided to do with the current render. */
export type GuardDecision =
  | { kind: 'loading' }
  | { kind: 'render' }
  | { kind: 'redirect'; to: string; state?: ReturnState }
  | { kind: 'handoff'; url: string }
  | { kind: 'unverified' };

/** How the signed-in guard carries the return path to the sign-in page. */
export type ReturnCarrier = 'state' | 'query';

/** Options for {@link useRequireAuth} and {@link RequireAuth}. */
export interface RequireAuthOptions {
  /** The sign-in route, such as `/login`. */
  signInPath: string;
  /**
   * Answer `unverified` for a signed-in user whose `email_verified` is
   * `false`. A user with no such field counts as verified.
   */
  requireVerifiedEmail?: boolean;
  /**
   * How the return path travels. `state` puts it in `state.from` only;
   * `query` also writes `?returnTo=` on the sign-in URL, so it survives a
   * provider round trip that drops router state. A function chooses per
   * location. Defaults to `state`.
   */
  returnVia?: ReturnCarrier | ((location: ReturnLocation) => ReturnCarrier);
}

/** Options for {@link useRequireGuest} and {@link RequireGuest}. */
export interface RequireGuestOptions {
  /** Where a signed-in visitor goes when nothing names a return path. */
  home: string;
  /** The sign-in route, never honoured as a return path. */
  signInPath: string;
  /**
   * The exact pathnames on the identity origin a signed-in visitor may be
   * handed back to from `?returnTo=`, such as `/api/auth/authorize`.
   */
  handOffPaths?: readonly string[];
  /**
   * The identity origin hand-off URLs must sit on. An empty or root relative
   * value means the page's own origin.
   */
  identityOrigin: string;
  /** The page's own origin. Defaults to `globalThis.location.origin`. */
  pageOrigin?: string;
}

/**
 * The path, query and fragment of a location as one string.
 *
 * @param location - The location.
 * @returns The joined path.
 */
function pathOf(location: ReturnLocation): string {
  return `${location.pathname}${location.search ?? ''}${location.hash ?? ''}`;
}

/**
 * The return path a router state's `from` carries, or null.
 *
 * @param state - The untyped router state.
 * @returns The joined path, or null when the state carries none.
 */
function returnPathFromState(state: unknown): string | null {
  const from = readField(state, 'from');
  const pathname = readField(from, 'pathname');
  if (typeof pathname !== 'string') {
    return null;
  }
  const search = readField(from, 'search');
  const hash = readField(from, 'hash');
  return pathOf({
    pathname,
    search: typeof search === 'string' ? search : '',
    hash: typeof hash === 'string' ? hash : '',
  });
}

/**
 * Where a signed-in visitor on a guest route should land: a safe `?returnTo=`
 * path, else a safe `state.from`, else `home`. The sign-in path is never
 * honoured, so a return cannot loop back onto the form.
 *
 * @param returnTo - The `?returnTo=` value, or null.
 * @param state - The untyped router state.
 * @param home - The fallback destination.
 * @param signInPath - The sign-in route to refuse.
 * @returns The destination.
 */
export function resolveReturnPath(
  returnTo: string | null,
  state: unknown,
  home: string,
  signInPath: string
): string {
  const options = { excludePaths: [signInPath] };
  if (isSafeReturnPath(returnTo, options)) {
    return returnTo;
  }
  return safeReturnPath(returnPathFromState(state), home, options);
}

/**
 * Whether the user record says its email address is unverified.
 *
 * @param user - The signed-in user, of whatever shape the product loads.
 * @returns True only when `email_verified` is exactly `false`.
 */
function isUnverified(user: unknown): boolean {
  return readField(user, 'email_verified') === false;
}

/**
 * Decides a signed-in route: `loading` until the session first settles,
 * `redirect` to the sign-in page with the return path when no session is
 * held, `unverified` when asked to gate on the email, and `render` otherwise.
 *
 * The decision gates on `isLoading` and `isAuthenticated`, never `isBusy`, so
 * a later token call does not unmount the route.
 *
 * @param options - The sign-in route and how to carry the return path.
 * @returns The decision.
 */
export function useRequireAuth(options: RequireAuthOptions): GuardDecision {
  const { isLoading, isAuthenticated, user } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return { kind: 'loading' };
  }
  if (!isAuthenticated) {
    const from: ReturnLocation = {
      pathname: location.pathname,
      search: location.search,
      hash: location.hash,
    };
    const { returnVia = 'state' } = options;
    const carrier =
      typeof returnVia === 'function' ? returnVia(from) : returnVia;
    const to =
      carrier === 'query'
        ? `${options.signInPath}?${new URLSearchParams({ [RETURN_TO_PARAM]: pathOf(from) }).toString()}`
        : options.signInPath;
    return { kind: 'redirect', to, state: { from } };
  }
  if (options.requireVerifiedEmail === true && isUnverified(user)) {
    return { kind: 'unverified' };
  }
  return { kind: 'render' };
}

/** What an identity hand-off on a sign-in URL asks for. */
export interface IdentityHandOff {
  /** The identity route to send the browser back to once signed in. */
  returnTo: string;
  /** Whether `prompt=login` asks for a fresh sign-in over a live session. */
  reauthenticate: boolean;
}

/** Options for {@link identityHandOff} and {@link useIdentityHandOff}. */
export type IdentityHandOffOptions = Pick<
  RequireGuestOptions,
  'handOffPaths' | 'identityOrigin' | 'pageOrigin'
>;

/**
 * The identity hand-off a sign-in URL carries, or null.
 *
 * An identity route, such as the MCP authorize endpoint or the device approval
 * page, sends a browser to sign in with `?returnTo=` naming itself, and with
 * `prompt=login` when it needs a fresh sign-in. The return is honoured only
 * when {@link identityReturnUrl} accepts it for one of `handOffPaths`, so the
 * parameter cannot bounce a visitor to any other page or site.
 *
 * @param search - The sign-in page's query string, with or without its `?`.
 * @param options - The allowed identity paths and origins.
 * @returns The hand-off, or null when the URL carries no acceptable one.
 */
export function identityHandOff(
  search: string,
  options: IdentityHandOffOptions
): IdentityHandOff | null {
  const params = new URLSearchParams(search);
  const value = params.get(RETURN_TO_PARAM);
  for (const path of options.handOffPaths ?? []) {
    const returnTo = identityReturnUrl(value, {
      identityOrigin: options.identityOrigin,
      path,
      ...(options.pageOrigin === undefined
        ? {}
        : { pageOrigin: options.pageOrigin }),
    });
    if (returnTo !== null) {
      return {
        returnTo,
        reauthenticate: params.get('prompt') === FRESH_LOGIN_PROMPT,
      };
    }
  }
  return null;
}

/**
 * The identity hand-off in the current URL, or null. The sign-in page calls it
 * so that, after a fresh sign-in `prompt=login` asked for, it can send the
 * browser back to `returnTo` itself, since {@link RequireGuest} keeps the form
 * up for that request. Memoised on the query string and the options, so pass
 * a stable `handOffPaths` array and effects keyed on the result run once per
 * hand-off.
 *
 * @param options - The allowed identity paths and origins.
 * @returns The hand-off, or null.
 */
export function useIdentityHandOff(
  options: IdentityHandOffOptions
): IdentityHandOff | null {
  const { search } = useLocation();
  const { handOffPaths, identityOrigin, pageOrigin } = options;
  return useMemo(
    () =>
      identityHandOff(search, {
        identityOrigin,
        ...(handOffPaths === undefined ? {} : { handOffPaths }),
        ...(pageOrigin === undefined ? {} : { pageOrigin }),
      }),
    [search, handOffPaths, identityOrigin, pageOrigin]
  );
}

/**
 * Decides a signed-out route, such as the sign-in page: `loading` until the
 * session first settles, `render` for a visitor with no session or with a
 * sign-in in flight, and otherwise sends a signed-in visitor on.
 *
 * A `?returnTo=` naming one of `handOffPaths` on the identity origin answers
 * `handoff` with that URL, unless `prompt=login` asks for a fresh sign-in, in
 * which case the form renders. Anything else answers `redirect` to the path
 * {@link resolveReturnPath} picks.
 *
 * The redirect waits on `!isBusy`, so a second sign-in leg in flight, such as
 * an MFA challenge, keeps the form mounted.
 *
 * @param options - The home route, the sign-in route and the hand-off rules.
 * @returns The decision.
 */
export function useRequireGuest(options: RequireGuestOptions): GuardDecision {
  const { isLoading, isAuthenticated, isBusy } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return { kind: 'loading' };
  }
  if (!isAuthenticated || isBusy) {
    return { kind: 'render' };
  }
  const handOff = identityHandOff(location.search, options);
  if (handOff !== null) {
    return handOff.reauthenticate
      ? { kind: 'render' }
      : { kind: 'handoff', url: handOff.returnTo };
  }
  const returnTo = new URLSearchParams(location.search).get(RETURN_TO_PARAM);
  return {
    kind: 'redirect',
    to: resolveReturnPath(
      returnTo,
      location.state,
      options.home,
      options.signInPath
    ),
  };
}

/**
 * Sends the browser to a URL outside the router with a full navigation.
 *
 * @param url - The absolute URL.
 */
function assignLocation(url: string): void {
  currentLocation()?.assign(url);
}

/**
 * The element for a `render` decision: the children, or the nested route.
 *
 * @param children - The guarded content, when given.
 * @returns The children, or an `Outlet`.
 */
function rendered(children: ReactNode): ReactNode {
  return children === undefined ? createElement(Outlet) : children;
}

/**
 * The element for a `redirect` decision.
 *
 * @param to - The destination.
 * @param state - The router state to hand it.
 * @returns A replacing `Navigate`.
 */
function redirectTo(to: string, state: ReturnState | undefined): ReactElement {
  return createElement(Navigate, { to, state, replace: true });
}

/** Props for {@link RequireAuth}. */
export interface RequireAuthProps extends RequireAuthOptions {
  /** Shown while the session settles, such as the application's spinner. */
  fallback: ReactNode;
  /** Shown in place of the route for an unverified user. */
  unverified?: ReactNode;
  /** The guarded content. Without it the nested route renders. */
  children?: ReactNode;
}

/**
 * Renders its children, or the nested route, for a signed-in user, and acts
 * on every other {@link useRequireAuth} decision.
 *
 * @param props - The guard options and what to show for each state.
 * @returns The element for the decision.
 */
export function RequireAuth({
  fallback,
  unverified = null,
  children,
  ...options
}: RequireAuthProps): ReactNode {
  const decision = useRequireAuth(options);
  switch (decision.kind) {
    case 'loading':
    case 'handoff':
      return fallback;
    case 'redirect':
      return redirectTo(decision.to, decision.state);
    case 'unverified':
      return unverified;
    case 'render':
      return rendered(children);
  }
}

/** Props for {@link RequireGuest}. */
export interface RequireGuestProps extends RequireGuestOptions {
  /** Shown while the session settles and while a hand-off leaves the app. */
  fallback: ReactNode;
  /**
   * Leaves for a hand-off URL. Defaults to `location.assign`; pass the
   * application's own navigation to intercept it.
   */
  onHandOff?: (url: string) => void;
  /** The guarded content. Without it the nested route renders. */
  children?: ReactNode;
}

/**
 * Renders its children, or the nested route, for a visitor with no session,
 * and acts on every other {@link useRequireGuest} decision. A hand-off shows
 * the fallback and leaves the app once, in an effect.
 *
 * @param props - The guard options and what to show while waiting.
 * @returns The element for the decision.
 */
export function RequireGuest({
  fallback,
  onHandOff = assignLocation,
  children,
  ...options
}: RequireGuestProps): ReactNode {
  const decision = useRequireGuest(options);
  const handOffUrl = decision.kind === 'handoff' ? decision.url : null;
  const leave = useRef(onHandOff);
  leave.current = onHandOff;
  const left = useRef<string | null>(null);

  useEffect(() => {
    if (handOffUrl !== null && left.current !== handOffUrl) {
      left.current = handOffUrl;
      leave.current(handOffUrl);
    }
  }, [handOffUrl]);

  switch (decision.kind) {
    case 'loading':
    case 'handoff':
    case 'unverified':
      return fallback;
    case 'redirect':
      return redirectTo(decision.to, decision.state);
    case 'render':
      return rendered(children);
  }
}
