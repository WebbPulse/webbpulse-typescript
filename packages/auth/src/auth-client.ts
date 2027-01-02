/**
 * The auth client of section 7.1 of the identity standard. The access token
 * lives in one instance-scoped field and nowhere a script can read back after a
 * reload; the httpOnly refresh cookie repairs it on startup. Three invariants
 * hold: one in-flight refresh, one retry per 401 with no recursion, and
 * `credentials: 'include'` on every call.
 */

import {
  ApiError,
  ApiNetworkError,
  ApiTimeoutError,
  createApiClient,
  getWebbPulseError,
  parseResponse,
  subscribeToNetworkRecovery,
  type ApiClient,
  type ApiClientOptions,
  type ApiResponse,
  type ResponseParser,
} from '@webbpulse/api-client';

import {
  type AccountPaths,
  type EmailChangeConfirmOutcome,
  type EmailChangeRequestOutcome,
  type SessionListOutcome,
  type SessionRevokeOthersOutcome,
  type SessionRevokeOutcome,
  classifyAccountError,
  parseAccountSessions,
} from './account.js';
import {
  classifyLinkError,
  type EmailFlowPaths,
  type EmailRequestOutcome,
  type EmailVerificationOutcome,
  type PasswordResetOutcome,
} from './email-flows.js';
import {
  DESKTOP_HANDOFF_CHALLENGE_METHOD,
  type DesktopHandoffExchangeOutcome,
  type DesktopHandoffMintOutcome,
  type DesktopHandoffPaths,
  classifyDesktopHandoffError,
  desktopHandoffCallbackUrl,
  desktopHandoffRefusal,
  isDesktopHandoffChallenge,
  isDesktopHandoffVerifier,
  isHandoffSchemeAllowed,
  normaliseHandoffAllowlist,
  normaliseHandoffScheme,
  readDesktopHandoffCallback,
  readDesktopHandoffRequest,
} from './desktop-handoff.js';
import {
  type ExtensionHandoffMintOutcome,
  type ExtensionHandoffPaths,
  handoffCallbackUrl,
  isExtensionHandoffState,
  normaliseExtensionAllowlist,
  readExtensionHandoffCallback,
  readExtensionHandoffRequest,
  readExtensionHandoffTarget,
} from './extension-handoff.js';
import { openAccountChannel, type AccountChannel } from './account-channel.js';
import { AuthSessionEndedError, getAuthErrorCode } from './errors.js';
import {
  classifyOAuthError,
  parseOAuthLinks,
  type OAuthLinkOutcome,
  type OAuthLinksOutcome,
  type OAuthPaths,
  type OAuthRefusal,
  type OAuthStartOptions,
  type OAuthUnlinkOutcome,
} from './oauth.js';
import {
  classifyMfaError,
  classifyMfaRequestFailure,
  classifyPasswordStepUpError,
  type MfaPaths,
  type PasswordStepUpOutcome,
  type MfaRefusal,
  type MfaRequestFailed,
  type RecoveryCodesOutcome,
  type StepUpOutcome,
  type TotpActivationOutcome,
  type TotpDisableOutcome,
  type TotpEnrolmentOutcome,
} from './mfa.js';
import {
  classifyPasskeyError,
  credentialToJSON,
  parsePasskey,
  parsePasskeyChallenge,
  parsePasskeys,
  toCreationOptions,
  toRequestOptions,
  type PasskeyChallenge,
  type PasskeyClassifyOptions,
  type PasskeyDeleteOutcome,
  type PasskeyListOutcome,
  type PasskeyMfaOutcome,
  type PasskeyPaths,
  type PasskeyRefusal,
  type PasskeyRegistrationOutcome,
  type PasskeyRenameOutcome,
  type PasskeySignInOutcome,
  type PasskeyStepUpOutcome,
  type WebAuthnAdapter,
} from './passkeys.js';
import {
  beginOwedSignOut,
  canLockSignOut,
  clearOwedSignOut,
  holdLockForSignIn,
  readOwedSignOut,
  saveOwedSignOut,
  withSignOutLock,
  type OwedSignOut,
} from './owed-sign-out.js';
import { readAuthTime, readSessionId, readSubject } from './token-claims.js';
import { currentLocation, currentNavigator, readField } from './guards.js';

/** Status of the session, as a single field. */
export type AuthStatus =
  /** No silent refresh has settled yet. Render nothing session dependent. */
  | 'unknown'
  /** A session call is in flight. */
  | 'loading'
  /** An access token is held. */
  | 'authenticated'
  /** No session. */
  | 'anonymous';

/** Immutable snapshot of the auth state. */
export interface AuthState<TUser> {
  status: AuthStatus;
  /** The signed in user, when the product supplied a `loadUser` hook. */
  user: TUser | null;
  /**
   * Whether an access token is currently held. Separate from `status`, which a
   * proactive refresh moves to `'loading'` while the old token is still valid.
   */
  hasAccessToken: boolean;
  /** Last error from a session operation, cleared on the next success. */
  error: Error | null;
  /**
   * The ending of the session, whatever the status code that ended it, cleared
   * by the next successful `login` or `initialize`. Distinct from `error`, which
   * stays silent on an ordinary 401 expiry, so this is the field to read as
   * "the session ended".
   */
  sessionEnded: AuthSessionEndedError | null;
  /** Pending MFA challenge, when a login returned one. */
  pendingMfa: MfaChallenge | null;
  /**
   * Whether the session has ever been known. False only from construction until
   * the first settled answer, `'authenticated'` or `'anonymous'`, from
   * `initialize` or from any session call. It never returns to false, so a later
   * `'loading'` is in-flight work rather than an unknown session, and a route
   * guard can gate on this instead of on `status`.
   */
  settled: boolean;
  /**
   * When the refresh the server asked to wait runs again, in epoch
   * milliseconds, or null while none is waiting. Set while `status` is
   * `'loading'`, it means the session of this page load could not be checked
   * yet, which is neither signed in nor signed out.
   */
  retryAt: number | null;
  /**
   * Whether the last sign-out on this device is not confirmed by the server, so
   * its session may still be open there. Show that instead of "signed out".
   */
  signOutUnconfirmed: boolean;
}

/**
 * What the server said about a sign-out. The client is signed out either way.
 *
 * - `confirmed`: everything asked for was ended.
 * - `partial`: this session was ended, but not every other one was.
 * - `unconfirmed`: the session may still be open on the server.
 */
export type SignOutOutcome = 'confirmed' | 'partial' | 'unconfirmed';

/** What the server returns when a login needs a second factor. */
export interface MfaChallenge {
  /**
   * The short lived MFA ticket. Audience-scoped, single use and five minutes
   * long, so it is not an access token and buys nothing on its own.
   */
  ticket: string;
  /** The factors this account can satisfy, for example `['totp','webauthn']`. */
  factors: string[];
}

/** A successful login or MFA completion. */
export interface AuthSuccess<TUser> {
  mfaRequired: false;
  user: TUser | null;
  /** Seconds until the access token expires, as the server reported it. */
  expiresIn: number | undefined;
}

/** A login that stopped at the first leg because a second factor is needed. */
export interface AuthMfaRequired {
  mfaRequired: true;
  ticket: string;
  factors: string[];
}

/** What {@link AuthClient.login} resolves to. */
export type LoginOutcome<TUser> = AuthSuccess<TUser> | AuthMfaRequired;

/**
 * What {@link AuthClient.signUp} resolves to. `signedIn` is false when the route
 * issued no session, which is also its neutral answer for a taken address.
 */
export type SignUpOutcome<TUser> =
  | { signedIn: true; user: TUser | null; expiresIn: number | undefined }
  | { signedIn: false };

/** Credentials for a password login. */
export interface PasswordCredentials {
  email: string;
  password: string;
  [key: string]: unknown;
}

/**
 * The token side of the client, as `@webbpulse/api-client` sees it.
 * Deliberately narrow, so the dependency edge stays one way: auth depends on
 * api-client, never the reverse.
 */
export interface AuthTokenProvider {
  /** The access token held in memory, or null. Synchronous by design. */
  getAccessToken(): string | null;
  /**
   * Refreshes and resolves the new access token, or null when the session is
   * gone. Concurrent callers must share one in-flight request.
   */
  refresh(): Promise<string | null>;
  /**
   * The token to send once the first refresh of the page load has settled, so a
   * request made during boot waits for the restored session rather than going
   * out anonymous. Starts no refresh of its own.
   */
  waitForToken(): Promise<string | null>;
  /**
   * The account this client is tied to, or null while none is known. A request
   * compares it with the account it was made under before it is sent.
   */
  getAccountId(): string | null;
}

export type { WebAuthnAdapter } from './passkeys.js';

/** Where the identity routes live, relative to the base URL. */
export interface AuthPaths
  extends
    AccountPaths,
    EmailFlowPaths,
    MfaPaths,
    OAuthPaths,
    PasskeyPaths,
    DesktopHandoffPaths,
    ExtensionHandoffPaths {
  /** Defaults to `/api/auth/login`. */
  login?: string;
  /** Defaults to `/api/auth/login/totp`. */
  totp?: string;
  /** Defaults to `/api/auth/refresh`. */
  refresh?: string;
  /** Defaults to `/api/auth/logout`. */
  logout?: string;
  /** Defaults to `/api/auth/logout-all`. */
  logoutAll?: string;
  /** Defaults to `/api/auth/register`. */
  register?: string;
}

const DEFAULT_PATHS: Required<AuthPaths> = {
  login: '/api/auth/login',
  totp: '/api/auth/login/totp',
  refresh: '/api/auth/refresh',
  logout: '/api/auth/logout',
  logoutAll: '/api/auth/logout-all',
  register: '/api/auth/register',
  passkeyRegisterOptions: '/api/auth/passkeys/register/options',
  passkeyRegisterVerify: '/api/auth/passkeys/register/verify',
  passkeyLoginOptions: '/api/auth/login/passkey/options',
  passkeyLoginVerify: '/api/auth/login/passkey/verify',
  passkeys: '/api/auth/passkeys',
  oauthStart: '/api/auth/oauth',
  oauthLinks: '/api/auth/oauth/links',
  verifyEmail: '/api/auth/verify-email',
  verifyEmailConfirm: '/api/auth/verify-email/confirm',
  passwordReset: '/api/auth/reset',
  passwordResetConfirm: '/api/auth/reset/confirm',
  totpEnrol: '/api/auth/totp/enrol',
  totpActivate: '/api/auth/totp/activate',
  totpDisable: '/api/auth/totp/disable',
  recoveryCodes: '/api/auth/recovery-codes',
  stepUp: '/api/auth/step-up',
  stepUpPasskeyOptions: '/api/auth/step-up/passkey/options',
  loginMfaPasskeyOptions: '/api/auth/login/mfa/passkey/options',
  loginMfaPasskeyVerify: '/api/auth/login/mfa/passkey/verify',
  desktopHandoff: '/api/auth/desktop-handoff',
  desktopHandoffExchange: '/api/auth/desktop-handoff/exchange',
  extensionHandoff: '/api/auth/extension/handoff',
  extensionHandoffExchange: '/api/auth/extension/token',
  sessions: '/api/auth/sessions',
  sessionsRevokeOthers: '/api/auth/sessions/revoke-others',
  emailChange: '/api/auth/email/change',
  emailChangeConfirm: '/api/auth/email/change/confirm',
};

/** Construction options. */
export interface AuthClientOptions<TUser = unknown> {
  /**
   * Origin of the API, ignored when `client` is supplied. One of `baseUrl` and
   * `client` is required.
   */
  baseUrl?: string;
  /**
   * An existing client to make identity calls through, to share one retry
   * policy and fetch implementation with the rest of the application. Never give
   * it an `auth` pointing back at this client, which would recurse a refresh
   * through the very calls that perform one. Attaching the session token to it
   * is the caller's responsibility: unlike the client constructed from
   * `baseUrl`, this one is left exactly as supplied, so a `loadUser` hook
   * reaching an authenticated route needs a `getAuthToken` on it.
   */
  client?: ApiClient;
  /** Route overrides, when a product mounts identity somewhere else. */
  paths?: AuthPaths;
  /**
   * Loads the signed in user after a login or a successful refresh. Optional:
   * when omitted, `state.user` stays null and `status` still tracks the token.
   */
  loadUser?: (client: ApiClient) => Promise<TUser | null>;
  /**
   * Narrows the user a token response embeds, a zod or valibot schema or any
   * function from `unknown` to the user. Without it the embedded user is not
   * trusted and `loadUser` supplies the user instead. A body the parser rejects
   * reads as no embedded user, so `loadUser` still runs; when nothing recovers
   * the user, the rejection lands in `state.error`.
   */
  parseUser?: ResponseParser<TUser>;
  /**
   * Receives the product's boot data, the `boot` field a token response
   * embeds, as built by {@link receiveBootData}. Without it the field is
   * ignored. See {@link receiveBootData} for when it is delivered.
   */
  bootData?: BootDataReceiver;
  /**
   * Called once each time the session ends, whether by a failed refresh or a
   * logout. It does not fire on a startup refresh that found no cookie; read
   * `status === 'anonymous'` for that. React code reaches the same ending
   * through `state.sessionEnded` rather than this constructor hook.
   */
  onSessionEnded?: (error: AuthSessionEndedError) => void;
  /**
   * Fraction of `expires_in` at which the proactive refresh timer fires.
   * Defaults to 0.8.
   */
  proactiveRefreshRatio?: number;
  /**
   * Turns the proactive refresh timer off. Defaults to false, and worth setting
   * in a test or in server side rendering where a dangling timer holds a process
   * open.
   */
  disableProactiveRefresh?: boolean;
  /**
   * The wait before retrying a refresh that failed at the network layer,
   * doubled after each further failure. Defaults to 1000. The retry also runs
   * at once when the shared reachability signal sees the network answer again.
   */
  refreshRetryBaseMs?: number;
  /** The cap on the wait between those retries. Defaults to 30000. */
  refreshRetryMaxMs?: number;
  /** WebAuthn adapter. Defaults to `navigator.credentials` when present. */
  webAuthn?: WebAuthnAdapter;
  /**
   * Options merged into the client this constructs from `baseUrl`. That client
   * reads the access token lazily, so a `loadUser` hook given it sends the
   * current bearer token.
   */
  clientOptions?: Omit<ApiClientOptions, 'baseUrl' | 'getAuthToken'>;
  /** Injected for tests. Defaults to `globalThis.setTimeout`. */
  setTimeoutImpl?: (handler: () => void, ms: number) => TimerHandle;
  /** Injected for tests. Defaults to `globalThis.clearTimeout`. */
  clearTimeoutImpl?: (handle: TimerHandle) => void;
  /** Full page navigation for the OAuth redirect. Defaults to `location.assign`. */
  navigate?: (url: string) => void;
  /**
   * Custom URL schemes a desktop handoff may target, such as `['myapp']`. Set it
   * per environment to match the server's `IDENTITY_DESKTOP_HANDOFF_SCHEMES`.
   * Empty or omitted allows none. A web scheme or a malformed entry throws.
   */
  desktopHandoffSchemes?: readonly string[];
  /**
   * Chrome extension ids an extension handoff may target. Set it per environment
   * to match the server's allowlist. Empty or omitted allows none. A malformed
   * id throws.
   */
  extensionHandoffIds?: readonly string[];
}

/**
 * The handle a timer is armed with. The platform's own `setTimeout` handle, so
 * an injected `setTimeoutImpl` hands back a value the global `clearTimeout`
 * accepts.
 */
export type TimerHandle = ReturnType<typeof setTimeout>;

/**
 * Arms a timer through the global `setTimeout`.
 *
 * @param handler - Runs when the timer fires.
 * @param ms - The delay in milliseconds.
 * @returns The timer's handle.
 */
function setGlobalTimeout(handler: () => void, ms: number): TimerHandle {
  return setTimeout(handler, ms);
}

/**
 * Clears a timer through the global `clearTimeout`.
 *
 * @param handle - The handle the timer was armed with.
 */
function clearGlobalTimeout(handle: TimerHandle): void {
  clearTimeout(handle);
}

/**
 * Fields of a token response, as the identity service writes it. Every field
 * stays `unknown` until the code that uses it narrows it; `user` is narrowed
 * by the caller's `parseUser` and `boot` by the parser given to
 * {@link receiveBootData}.
 */
interface TokenResponseBody {
  access_token: unknown;
  expires_in: unknown;
  mfa_required: unknown;
  mfa_ticket: unknown;
  factors: unknown;
  user: unknown;
  boot: unknown;
}

/**
 * The refusal of an access token that names no account.
 *
 * @returns The error, which carries nothing from the token.
 */
function accountUnknownError(): AuthSessionEndedError {
  return new AuthSessionEndedError({
    message: 'Sign-in could not be completed because the account is unknown.',
    reason: 'account-unknown',
  });
}

/**
 * Whether an error is the refusal of a token that names no account.
 *
 * @param error - The thrown value.
 * @returns True for that refusal.
 */
function isAccountUnknown(error: unknown): boolean {
  return (
    error instanceof AuthSessionEndedError && error.reason === 'account-unknown'
  );
}

/** A refresh the server accepted: the new token and what the body embedded. */
interface RefreshOutcome {
  token: string;
  /** The embedded user, unparsed. */
  user: unknown;
  /** The embedded boot data, unparsed. */
  boot: unknown;
  /** The session epoch the refresh ran in. */
  epoch: number;
}

/**
 * Where a token response's boot data goes. Built by {@link receiveBootData},
 * which keeps the product's boot type out of the client's own type parameters.
 */
export interface BootDataReceiver {
  /**
   * Validates one embedded `boot` value and hands it to the product. Never
   * throws: a rejection or a failing handler goes to the receiver's `onError`.
   *
   * @param raw - The `boot` field as the response carried it.
   */
  readonly receive: (raw: unknown) => void;
}

/** Options for {@link receiveBootData}. */
export interface BootDataOptions<TBoot> {
  /**
   * Narrows the boot data, a zod or valibot schema or any function from
   * `unknown` to `TBoot`. Required: boot data is never trusted unparsed.
   */
  parse: ResponseParser<TBoot>;
  /**
   * Receives the parsed boot data, typically to seed a query cache. Runs
   * before the client reports `'authenticated'`, so queries mounted on that
   * status find the cache already seeded.
   */
  onBoot: (boot: TBoot) => void;
  /**
   * Receives a rejected boot value or an `onBoot` that threw. The session is
   * unaffected, and the product falls back to its own boot requests. The
   * rejection's message carries no response body.
   */
  onError?: (error: Error) => void;
}

/**
 * Builds the {@link AuthClientOptions.bootData} receiver, so a product can read
 * its own boot data (a workspace list, say) off the token response that
 * settles the session instead of making a second request for it.
 *
 * Only the response's `boot` field is handed over, never the rest of the body,
 * so the token never reaches the product's handler. It is delivered when a
 * token response settles the session: the startup refresh, a login, an MFA
 * completion, a sign-up and a handoff exchange. Proactive and on-401 refreshes
 * leave it alone, so a live cache is not overwritten mid-session. An absent or
 * null `boot` calls nothing.
 *
 * @param options - The parser and the handlers.
 * @returns The receiver to pass as `bootData`.
 */
export function receiveBootData<TBoot>(
  options: BootDataOptions<TBoot>
): BootDataReceiver {
  const report = (error: unknown): void => {
    options.onError?.(
      error instanceof Error ? error : new Error(String(error))
    );
  };
  return {
    receive(raw: unknown): void {
      if (raw === undefined || raw === null) {
        return;
      }
      let boot: TBoot;
      try {
        boot = parseResponse(options.parse, raw);
      } catch (error) {
        report(error);
        return;
      }
      try {
        options.onBoot(boot);
      } catch (error) {
        report(error);
      }
    },
  };
}

/**
 * Reads the token response fields off an untyped body. Never throws: a body
 * that is not an object reads as every field absent, which each caller already
 * treats as a malformed answer.
 *
 * @param value - The parsed response body.
 * @returns The fields, each still unknown.
 */
function parseTokenResponse(value: unknown): TokenResponseBody {
  return {
    access_token: readField(value, 'access_token'),
    expires_in: readField(value, 'expires_in'),
    mfa_required: readField(value, 'mfa_required'),
    mfa_ticket: readField(value, 'mfa_ticket'),
    factors: readField(value, 'factors'),
    user: readField(value, 'user'),
    boot: readField(value, 'boot'),
  };
}

/**
 * Reads a string field off an untyped body.
 *
 * @param value - The parsed response body.
 * @param key - The field to read.
 * @returns The field when it is a string, otherwise an empty string.
 */
function stringField(value: unknown, key: string): string {
  const field = readField(value, key);
  return typeof field === 'string' ? field : '';
}

/**
 * The string entries of a value that should be a string array.
 *
 * @param value - The raw field.
 * @returns The strings in it, or an empty list when it is not an array.
 */
function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v) => typeof v === 'string') : [];
}

/**
 * Which refusals each link route models. Explicit sets rather than one
 * permissive classifier, so a code that is a legitimate outcome on one route
 * cannot become a silent success on another.
 */
const EMAIL_REQUEST_REASONS: ReadonlySet<'rate-limited' | 'unavailable'> =
  new Set(['rate-limited', 'unavailable'] as const);

const CONFIRM_LINK_REASONS: ReadonlySet<
  'invalid-link' | 'rate-limited' | 'unavailable'
> = new Set(['invalid-link', 'rate-limited', 'unavailable'] as const);

const RESET_CONFIRM_REASONS: ReadonlySet<
  'invalid-link' | 'rate-limited' | 'unavailable' | 'password-rejected'
> = new Set([
  'invalid-link',
  'rate-limited',
  'unavailable',
  'password-rejected',
] as const);

/**
 * Which refusals each MFA route models, on the same rule the link routes follow.
 * `invalid-code` appears on every route that presents a code, which is all of
 * them except enrol.
 */
const ENROL_REASONS: ReadonlySet<
  'already-enabled' | 'rate-limited' | 'unavailable'
> = new Set(['already-enabled', 'rate-limited', 'unavailable'] as const);

const ACTIVATE_REASONS: ReadonlySet<
  'invalid-code' | 'no-pending-enrolment' | 'rate-limited' | 'unavailable'
> = new Set([
  'invalid-code',
  'no-pending-enrolment',
  'rate-limited',
  'unavailable',
] as const);

const CODE_REASONS: ReadonlySet<
  'invalid-code' | 'rate-limited' | 'unavailable'
> = new Set(['invalid-code', 'rate-limited', 'unavailable'] as const);

/**
 * Which refusals each OAuth management route models, on the same rule again.
 * `rate-limited` is on the attach alone, since it is the only one of the three
 * that starts an authorization.
 */
const LINK_REASONS: ReadonlySet<
  'already-linked' | 'provider-unavailable' | 'rate-limited'
> = new Set([
  'already-linked',
  'provider-unavailable',
  'rate-limited',
] as const);

const LIST_REASONS: ReadonlySet<'provider-unavailable'> = new Set([
  'provider-unavailable',
] as const);

const UNLINK_REASONS: ReadonlySet<
  'last-sign-in-method' | 'not-linked' | 'provider-unavailable'
> = new Set([
  'last-sign-in-method',
  'not-linked',
  'provider-unavailable',
] as const);

/**
 * The refusals each passkey method models, on the same rule again. `cancelled`,
 * `unsupported` and `rate-limited` are on the ceremony methods alone, and
 * `unavailable` on all five management routes, since a deployment with passkeys
 * off refuses every one of them.
 */
const REGISTER_REASONS: ReadonlySet<
  | 'rejected'
  | 'already-registered'
  | 'unavailable'
  | 'rate-limited'
  | 'cancelled'
  | 'unsupported'
> = new Set([
  'rejected',
  'already-registered',
  'unavailable',
  'rate-limited',
  'cancelled',
  'unsupported',
] as const);

const SIGN_IN_REASONS: ReadonlySet<
  'rejected' | 'unavailable' | 'rate-limited' | 'cancelled' | 'unsupported'
> = new Set([
  'rejected',
  'unavailable',
  'rate-limited',
  'cancelled',
  'unsupported',
] as const);

const PASSKEY_STEP_UP_REASONS: ReadonlySet<
  | 'rejected'
  | 'unavailable'
  | 'rate-limited'
  | 'cancelled'
  | 'unsupported'
  | 'no-passkeys'
> = new Set([
  'rejected',
  'unavailable',
  'rate-limited',
  'cancelled',
  'unsupported',
  'no-passkeys',
] as const);

const PASSKEY_MFA_REASONS: ReadonlySet<
  | 'rejected'
  | 'ticket-invalid'
  | 'unavailable'
  | 'no-passkeys'
  | 'rate-limited'
  | 'cancelled'
  | 'unsupported'
> = new Set([
  'rejected',
  'ticket-invalid',
  'unavailable',
  'no-passkeys',
  'rate-limited',
  'cancelled',
  'unsupported',
] as const);

/** Which refusals each account route models. */
const SESSION_REVOKE_REASONS: ReadonlySet<'not-found' | 'current-session'> =
  new Set(['not-found', 'current-session'] as const);

const EMAIL_CHANGE_REQUEST_REASONS: ReadonlySet<
  | 'invalid-email'
  | 'unchanged'
  | 'taken'
  | 'step-up-required'
  | 'unavailable'
  | 'rate-limited'
> = new Set([
  'invalid-email',
  'unchanged',
  'taken',
  'step-up-required',
  'unavailable',
  'rate-limited',
] as const);

const EMAIL_CHANGE_CONFIRM_REASONS: ReadonlySet<
  'invalid-link' | 'taken' | 'unavailable' | 'rate-limited'
> = new Set(['invalid-link', 'taken', 'unavailable', 'rate-limited'] as const);

const PASSKEY_LIST_REASONS: ReadonlySet<'unavailable'> = new Set([
  'unavailable',
] as const);

const RENAME_REASONS: ReadonlySet<
  'not-found' | 'name-required' | 'unavailable'
> = new Set(['not-found', 'name-required', 'unavailable'] as const);

const HANDOFF_MINT_REASONS: ReadonlySet<
  | 'scheme-not-allowed'
  | 'invalid-request'
  | 'not-authenticated'
  | 'unavailable'
  | 'rate-limited'
> = new Set([
  'scheme-not-allowed',
  'invalid-request',
  'not-authenticated',
  'unavailable',
  'rate-limited',
] as const);

const HANDOFF_EXCHANGE_REASONS: ReadonlySet<
  'scheme-not-allowed' | 'invalid' | 'refused' | 'unavailable' | 'rate-limited'
> = new Set([
  'scheme-not-allowed',
  'invalid',
  'refused',
  'unavailable',
  'rate-limited',
] as const);

const DELETE_REASONS: ReadonlySet<
  'not-found' | 'last-credential' | 'unavailable'
> = new Set(['not-found', 'last-credential', 'unavailable'] as const);

/**
 * WebAuthn creation options for the browser, preferring the browser's own
 * `parseCreationOptionsFromJSON`, which keeps pace with fields added after this
 * version. {@link toCreationOptions} is the fallback.
 *
 * @param json - The creation options JSON from the server.
 * @returns The options object to pass to `navigator.credentials.create`.
 */
function parseCreationOptions(json: Record<string, unknown>): unknown {
  const ctor:
    { parseCreationOptionsFromJSON?(value: unknown): unknown } | undefined =
    globalThis.PublicKeyCredential;
  if (typeof ctor?.parseCreationOptionsFromJSON === 'function') {
    return ctor.parseCreationOptionsFromJSON(json);
  }
  return toCreationOptions(json);
}

/**
 * @param json - The request options JSON from the server.
 * @see {@link parseCreationOptions}
 * @returns The options object to pass to `navigator.credentials.get`.
 */
function parseRequestOptions(json: Record<string, unknown>): unknown {
  const ctor:
    { parseRequestOptionsFromJSON?(value: unknown): unknown } | undefined =
    globalThis.PublicKeyCredential;
  if (typeof ctor?.parseRequestOptionsFromJSON === 'function') {
    return ctor.parseRequestOptionsFromJSON(json);
  }
  return toRequestOptions(json);
}

/**
 * What a refresh throws when a sign-in or sign-out happened while it ran. It
 * stays inside the client, which answers from the newer session instead.
 */
class RefreshOvertakenError extends Error {
  constructor() {
    super('A sign-in or sign-out overtook this refresh.');
    this.name = 'RefreshOvertakenError';
    Object.setPrototypeOf(this, RefreshOvertakenError.prototype);
  }
}

/**
 * What a startup refresh throws when the server asked it to wait. It stays
 * inside the client, which waits and tries again.
 */
class RefreshDeferredError extends Error {
  /**
   * @param delayMs - How long to wait before the next try.
   */
  constructor(readonly delayMs: number) {
    super('The server asked this refresh to wait.');
    this.name = 'RefreshDeferredError';
    Object.setPrototypeOf(this, RefreshDeferredError.prototype);
  }
}

/** The server's code for a sign-out that may be sent again. */
const SIGN_OUT_INCOMPLETE = 'SIGN_OUT_INCOMPLETE';

/** The least wait before each repeat of a sign-out, in milliseconds. */
const SIGN_OUT_REPEAT_MS: readonly number[] = [5_000, 20_000, 60_000];

/** The longest `Retry-After` a repeat of a sign-out waits out. */
const MAX_SIGN_OUT_WAIT_MS = 600_000;

/** What one sign-out request came back with. */
type SignOutAnswer =
  | { kind: 'confirmed' | 'partial' }
  | {
      kind: 'failed';
      /** Whether the request was abandoned here rather than refused. */
      aborted: boolean;
      /** Whether the server said the same request may be sent again. */
      repeatable: boolean;
      /** The wait the server asked for, in milliseconds. */
      waitMs: number;
    };

/**
 * Whether a request was abandoned by this page rather than failed.
 *
 * @param error - What the request failed with.
 * @returns True for an abort other than the client's own timeout.
 */
function isAborted(error: unknown): boolean {
  if (error instanceof ApiTimeoutError) {
    return error.timeoutMs === undefined;
  }
  const cause = error instanceof ApiNetworkError ? error.cause : error;
  return cause instanceof Error && cause.name === 'AbortError';
}

/**
 * Classifies a failed sign-out request.
 *
 * @param error - What the request failed with.
 * @returns The failure.
 */
function signOutFailure(error: unknown): SignOutAnswer {
  return {
    kind: 'failed',
    aborted: isAborted(error),
    repeatable:
      error instanceof ApiError &&
      error.status === 503 &&
      getWebbPulseError(error).errorCode === SIGN_OUT_INCOMPLETE,
    waitMs:
      error instanceof ApiError ? (error.retryAfterSeconds ?? 0) * 1000 : 0,
  };
}

/** The longest `Retry-After` a refresh waits out before it tries again. */
const MAX_REFRESH_WAIT_MS = 3_600_000;

/**
 * How long the server asked a refresh to wait.
 *
 * @param error - What the refresh failed with.
 * @returns The wait in milliseconds, zero when the answer named none, or null
 *   when the failure was not a 429 or a 503.
 */
function requestedWaitMs(error: unknown): number | null {
  if (
    !(error instanceof ApiError) ||
    (error.status !== 429 && error.status !== 503)
  ) {
    return null;
  }
  return Math.min(MAX_REFRESH_WAIT_MS, (error.retryAfterSeconds ?? 0) * 1000);
}

/**
 * The auth client.
 *
 * ```ts
 * const auth = createAuthClient({
 *   baseUrl: 'https://api.carmodpicker.com',
 *   onSessionEnded: () => router.navigate('/login'),
 * });
 *
 * await auth.initialize();
 * await auth.login({ email, password });
 * auth.getAccessToken();
 * ```
 */
export class AuthClient<TUser = unknown> implements AuthTokenProvider {
  /**
   * The access token. The one place it exists: there is exactly one copy and it
   * dies with the tab.
   */
  private accessToken: string | null = null;

  private readonly client: ApiClient;
  private readonly options: AuthClientOptions<TUser>;
  private readonly paths: Required<AuthPaths>;
  private readonly handoffSchemes: readonly string[];
  private readonly extensionIds: readonly string[];
  private readonly listeners = new Set<() => void>();

  /** The single in-flight refresh. Null when no refresh is running. */
  private refreshInFlight: Promise<string | null> | null = null;
  /** The single in-flight startup refresh, so `initialize` is idempotent. */
  private initializePromise: Promise<TUser | null> | null = null;
  private proactiveTimer: TimerHandle | null = null;
  /** When the held access token expires, in epoch milliseconds, or null. */
  private tokenExpiresAt: number | null = null;
  /** Drops the held token at its expiry while a refresh waits to run again. */
  private expiryTimer: TimerHandle | null = null;
  /** Stops the wait before a refresh is retried. */
  private stopRetryWait: (() => void) | null = null;
  /** Retries since the last refresh that succeeded. */
  private retryAttempts = 0;
  /** Whether the session is being kept through a refresh that will be retried. */
  private holdingSession = false;
  /** Whether the server asked for a wait, during which no refresh is sent. */
  private refreshPaused = false;
  private disposed = false;
  /**
   * The account the session belongs to, or null while none is known. Kept apart
   * from the token, so it outlives a token dropped at its expiry and a session
   * that expired.
   */
  private accountId: string | null = null;
  /** The last session id seen on a token of the current session. */
  private sessionId: string | null = null;
  /** Whether a sign-out ended the session, after which no refresh is sent. */
  private signedOut = false;
  private signingOut = false;
  /** The token an owed sign-out is repeated with. Never used for anything else. */
  private owedToken: string | null = null;
  /** The wait before an owed sign-out is repeated. */
  private owedTimer: TimerHandle | null = null;
  /** Stops the owed sign-out being sent. */
  private owedRequest: AbortController | null = null;
  /** The ending recorded when a different account took the session over. */
  private accountChange: AuthSessionEndedError | null = null;
  /** Counts sign-ins and sign-outs, so a refresh can tell one overtook it. */
  private sessionEpoch = 0;
  /** The channel to this origin's other tabs, opened with the first account. */
  private accountChannel: AccountChannel | null = null;

  private state: AuthState<TUser> = {
    status: 'unknown',
    user: null,
    hasAccessToken: false,
    error: null,
    sessionEnded: null,
    pendingMfa: null,
    settled: false,
    retryAt: null,
    signOutUnconfirmed: false,
  };

  constructor(options: AuthClientOptions<TUser>) {
    this.options = options;
    this.paths = { ...DEFAULT_PATHS, ...options.paths };
    this.handoffSchemes = normaliseHandoffAllowlist(
      options.desktopHandoffSchemes ?? []
    );
    this.extensionIds = normaliseExtensionAllowlist(
      options.extensionHandoffIds ?? []
    );

    if (options.client !== undefined) {
      this.client = options.client;
    } else {
      if (options.baseUrl === undefined || options.baseUrl === '') {
        throw new Error(
          'createAuthClient requires either baseUrl or an existing client.'
        );
      }
      this.client = createApiClient({
        ...options.clientOptions,
        baseUrl: options.baseUrl,
        credentials: options.clientOptions?.credentials ?? 'include',
        getAuthToken: () => this.accessToken,
      });
    }
  }

  /**
   * Current snapshot. Stable by reference until something changes.
   *
   * @returns The current state.
   */
  getState(): AuthState<TUser> {
    return this.state;
  }

  /**
   * The access token held in memory, or null. Synchronous, so
   * `@webbpulse/api-client` can read it on the hot path without awaiting.
   *
   * @returns The access token, or null.
   */
  getAccessToken(): string | null {
    return this.accessToken;
  }

  /**
   * The account this client is tied to, read from the token's `sub` claim. It
   * is set by the first token of the page and by every sign-in, survives an
   * expired session, and is null before the first token, after a sign-out, after
   * a change of account, and after a token that names no account is refused.
   *
   * @returns The account id, or null while none is known.
   */
  getAccountId(): string | null {
    return this.accountId;
  }

  /**
   * The token to send on a request, awaiting the first refresh of the page load
   * when one is still in flight. A hard reload leaves the token field null until
   * that refresh lands, so a domain request racing it would otherwise go out
   * with no `Authorization` header and take a 401.
   *
   * It starts no refresh of its own: with no session being restored it resolves
   * to the current token immediately, so a page that never signs in never waits.
   * A failed refresh resolves to null rather than rejecting, so a caller is
   * never left hanging on an ending session. It also resolves to null when the
   * account changed during the wait, so the caller never receives a token for an
   * account it did not ask about.
   *
   * @returns The access token, or null when there is no session.
   */
  async waitForToken(): Promise<string | null> {
    const pending = this.initializePromise ?? this.refreshInFlight;
    if (pending === null) {
      return this.accessToken;
    }
    const accountId = this.accountId;
    await pending.catch(() => undefined);
    return this.tokenFor(accountId);
  }

  /**
   * The held token, for a caller that began waiting under `accountId`.
   *
   * @param accountId - The account at the start of the wait, or null when none
   *   was known.
   * @returns The held token, or null when the account has changed since.
   */
  private tokenFor(accountId: string | null): string | null {
    return accountId === null || accountId === this.accountId
      ? this.accessToken
      : null;
  }

  /**
   * Subscribes to state changes. Returns the unsubscribe function.
   *
   * @param listener - Called with the new state on each change.
   * @returns A function that removes the listener.
   */
  subscribe(listener: (state: AuthState<TUser>) => void): () => void {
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
   * that can answer the session question, including the error paths, sets it
   * exactly once and no path can forget.
   *
   * @param patch - The fields to change.
   */
  private setState(patch: Partial<AuthState<TUser>>): void {
    const next = { ...this.state, ...patch };
    if (
      !next.settled &&
      (next.status === 'authenticated' || next.status === 'anonymous')
    ) {
      next.settled = true;
    }
    this.state = next;
    for (const notify of [...this.listeners]) {
      notify();
    }
  }

  /**
   * Adopts a new access token and arms the proactive refresh. The only writer of
   * the token other than the clear path, so the timer and the state can never
   * disagree with it about whether a session exists.
   *
   * @param token - The new access token.
   * @param expiresIn - The token lifetime in seconds, when the server sent one.
   */
  private adoptToken(token: string, expiresIn: number | undefined): void {
    this.cancelRetryHold();
    this.retryAttempts = 0;
    this.accessToken = token;
    this.tokenExpiresAt =
      expiresIn !== undefined && Number.isFinite(expiresIn) && expiresIn > 0
        ? Date.now() + expiresIn * 1000
        : null;
    this.scheduleProactiveRefresh(expiresIn);
  }

  /**
   * Adopts the token of a deliberate sign-in and ties the client to its
   * account, whichever account it was tied to before. A token that names no
   * account is refused, and ends any earlier session too, because the server has
   * already replaced that session's cookie.
   *
   * @param token - The new access token.
   * @param expiresIn - The token lifetime in seconds, when the server sent one.
   * @throws AuthSessionEndedError with reason `account-unknown` when the token
   *   is refused, leaving the client signed out.
   */
  private adoptSignIn(token: string, expiresIn: number | undefined): void {
    this.forgetOwedSignOut();
    this.signedOut = false;
    this.sessionId = null;
    if (readSubject(token) === null) {
      const refused = accountUnknownError();
      const hadSession = this.accessToken !== null;
      this.endSession(refused, {
        notify: hadSession,
        recordError: true,
        recordEnding: hadSession,
      });
      throw refused;
    }
    this.sessionEpoch += 1;
    this.accountChange = null;
    this.accountId = null;
    this.adoptRenewal(token, expiresIn);
  }

  /**
   * Adopts a token that renews the current session, refusing one issued to a
   * different account before it is stored. Once an account is known, a token
   * that names no account counts as different. With none known, it is refused.
   *
   * @param token - The renewed access token.
   * @param expiresIn - The token lifetime in seconds, when the server sent one.
   * @throws AuthSessionEndedError with reason `account-changed`, after the
   *   session has ended, or `account-unknown`, which the caller settles.
   */
  private adoptRenewal(token: string, expiresIn: number | undefined): void {
    const accountId = readSubject(token);
    if (this.accountId !== null && accountId !== this.accountId) {
      this.accountChannel?.announce(this.accountId);
      throw this.endForAccountChange();
    }
    if (accountId === null) {
      throw accountUnknownError();
    }
    this.accountId = accountId;
    this.sessionId = readSessionId(token) ?? this.sessionId;
    if (this.accountChannel === null && !this.disposed) {
      this.accountChannel = openAccountChannel(
        this.client.baseUrl,
        (replaced) => {
          if (replaced === this.accountId) {
            this.endForAccountChange();
          }
        }
      );
    }
    this.adoptToken(token, expiresIn);
  }

  /**
   * Ends this client's session because the browser's session now belongs to a
   * different account. The server is not called, since that would sign the other
   * account out, and no refresh runs again until a deliberate sign-in.
   *
   * @returns The recorded ending.
   */
  private endForAccountChange(): AuthSessionEndedError {
    const ended = new AuthSessionEndedError({
      message: 'The session now belongs to a different account.',
      reason: 'account-changed',
    });
    this.accountChange = ended;
    this.accountId = null;
    this.sessionId = null;
    this.endSession(ended, { notify: true, recordError: false });
    return ended;
  }

  /**
   * Drops the token and everything derived from it, on logout and on a failed
   * refresh. It never clears the cookie, which is httpOnly and the server's to
   * clear; the next silent refresh either revives the session or ends here
   * again.
   */
  private clearToken(): void {
    this.cancelRetryHold();
    this.holdingSession = false;
    this.accessToken = null;
    this.tokenExpiresAt = null;
    this.cancelProactiveRefresh();
  }

  /**
   * Keeps a live session through a refresh that failed at the network layer or
   * that the server asked to wait, so neither is a sign-out. The user and status
   * stay, the held token is dropped at its expiry so an expired token is never
   * sent, and the refresh runs again with backoff until it succeeds or a refusal
   * ends the session as usual.
   *
   * @param error - The failure the refresh hit.
   * @param requestedMs - The wait the server asked for, or null for a failure
   *   at the network layer.
   */
  private holdSession(error: Error, requestedMs: number | null): void {
    this.holdingSession = true;
    this.setState({ error });
    if (this.disposed) {
      return;
    }
    this.armExpiryDrop();
    this.waitToRetry(requestedMs, () => {
      void this.refresh().catch(() => undefined);
    });
  }

  /** Drops the held token once it expires, keeping the user and status. */
  private armExpiryDrop(): void {
    if (this.expiryTimer !== null || this.tokenExpiresAt === null) {
      return;
    }
    const drop = (): void => {
      this.expiryTimer = null;
      this.accessToken = null;
      this.tokenExpiresAt = null;
      this.cancelProactiveRefresh();
      this.setState({ hasAccessToken: false });
    };
    const remaining = this.tokenExpiresAt - Date.now();
    if (remaining <= 0) {
      drop();
      return;
    }
    const setTimeoutImpl = this.options.setTimeoutImpl ?? setGlobalTimeout;
    this.expiryTimer = setTimeoutImpl(drop, remaining);
  }

  /**
   * The next retry's backoff: `refreshRetryBaseMs` doubled per earlier attempt
   * up to `refreshRetryMaxMs`, or the wait the server asked for when longer.
   *
   * @param requestedMs - The wait the server asked for, or null for none.
   * @returns The wait in milliseconds.
   */
  private retryDelayMs(requestedMs: number | null): number {
    const base = this.options.refreshRetryBaseMs ?? 1_000;
    const max = this.options.refreshRetryMaxMs ?? 30_000;
    return Math.max(
      requestedMs ?? 0,
      Math.min(max, base * 2 ** this.retryAttempts)
    );
  }

  /**
   * Runs `retry` once the wait from {@link retryDelayMs} ends, replacing any
   * earlier wait. After a failure at the network layer it also runs as soon as
   * the shared reachability signal from `@webbpulse/api-client` sees the network
   * answer. A wait the server asked for runs in full, and pauses every refresh.
   *
   * @param requestedMs - The wait the server asked for, or null for a failure
   *   at the network layer.
   * @param retry - The refresh to run once the wait ends.
   * @param onStop - Runs instead of `retry` when the wait is cancelled.
   */
  private waitToRetry(
    requestedMs: number | null,
    retry: () => void,
    onStop: () => void = () => undefined
  ): void {
    this.stopRetryWait?.();
    const delayMs = this.retryDelayMs(requestedMs);
    this.retryAttempts += 1;
    const setTimeoutImpl = this.options.setTimeoutImpl ?? setGlobalTimeout;
    const clearTimeoutImpl =
      this.options.clearTimeoutImpl ?? clearGlobalTimeout;
    let timer: TimerHandle | null = null;
    let unsubscribe: () => void = () => undefined;
    const finish = (): void => {
      unsubscribe();
      if (timer !== null) {
        clearTimeoutImpl(timer);
        timer = null;
      }
      this.stopRetryWait = null;
      this.refreshPaused = false;
      if (this.state.retryAt !== null) {
        this.setState({ retryAt: null });
      }
    };
    const fire = (): void => {
      finish();
      retry();
    };
    this.stopRetryWait = () => {
      finish();
      onStop();
    };
    if (requestedMs === null) {
      unsubscribe = subscribeToNetworkRecovery(fire);
    } else {
      this.refreshPaused = true;
      this.setState({ retryAt: Date.now() + delayMs });
    }
    timer = setTimeoutImpl(fire, delayMs);
  }

  /** Cancels the expiry drop and the wait before a retry. */
  private cancelRetryHold(): void {
    this.stopRetryWait?.();
    if (this.expiryTimer === null) {
      return;
    }
    const clearTimeoutImpl =
      this.options.clearTimeoutImpl ?? clearGlobalTimeout;
    clearTimeoutImpl(this.expiryTimer);
    this.expiryTimer = null;
  }

  /**
   * Arms the proactive refresh at a share of the token's lifetime, replacing
   * any timer already armed.
   *
   * @param expiresIn - The token lifetime in seconds, when the server sent one.
   */
  private scheduleProactiveRefresh(expiresIn: number | undefined): void {
    this.cancelProactiveRefresh();
    if (
      this.options.disableProactiveRefresh === true ||
      this.disposed ||
      expiresIn === undefined ||
      !Number.isFinite(expiresIn) ||
      expiresIn <= 0
    ) {
      return;
    }
    const ratio = this.options.proactiveRefreshRatio ?? 0.8;
    const delayMs = Math.max(1, Math.floor(expiresIn * ratio * 1000));
    const setTimeoutImpl = this.options.setTimeoutImpl ?? setGlobalTimeout;
    this.proactiveTimer = setTimeoutImpl(() => {
      this.proactiveTimer = null;
      void this.refresh().catch(() => undefined);
    }, delayMs);
  }

  /**
   * Disarms the proactive refresh timer, if one is armed.
   */
  private cancelProactiveRefresh(): void {
    if (this.proactiveTimer === null) {
      return;
    }
    const clearTimeoutImpl =
      this.options.clearTimeoutImpl ?? clearGlobalTimeout;
    clearTimeoutImpl(this.proactiveTimer);
    this.proactiveTimer = null;
  }

  /**
   * Releases the proactive refresh timer and drops every subscriber. Call it on
   * teardown: a live timer holds a Node process open and keeps refreshing a
   * session nothing is watching.
   */
  dispose(): void {
    this.disposed = true;
    this.cancelProactiveRefresh();
    this.cancelRetryHold();
    this.cancelOwedRepeat();
    this.accountChannel?.close();
    this.accountChannel = null;
    this.listeners.clear();
  }

  /**
   * The silent refresh on load. A valid cookie signs the user in with no login
   * screen and anything else renders anonymous, resolving rather than rejecting
   * because no session is an expected answer at startup. Idempotent, so
   * StrictMode's double mount makes one request. A refresh that failed at the
   * network layer, as on an offline reload, runs again with backoff or once the
   * network answers, unless a sign-in has started or happened since. While
   * the server asks it to wait the status stays `loading`, with the next try in
   * `retryAt`, until a refresh answers or someone signs in.
   *
   * When an earlier sign-out is still unconfirmed, a refresh that answers with
   * that session ends it instead of signing in, and a refresh that cannot be
   * answered leaves the page signed out while it is retried. After a sign-out on
   * this page it does nothing.
   *
   * @returns The signed-in user, or null.
   */
  async initialize(): Promise<TUser | null> {
    if (this.initializePromise !== null) {
      return this.initializePromise;
    }
    if (this.accountChange !== null || this.signedOut) {
      return null;
    }
    if (this.refreshPaused) {
      return this.state.user;
    }
    const run = async (): Promise<TUser | null> => {
      if (!this.state.signOutUnconfirmed) {
        this.setState({ status: 'loading', error: null });
      }
      try {
        const outcome = await this.refreshAtStartup();
        return await this.settleAuthenticated(
          outcome.user,
          outcome.boot,
          outcome.epoch
        );
      } catch (error) {
        if (error instanceof RefreshOvertakenError) {
          return this.state.user;
        }
        const cause =
          error instanceof AuthSessionEndedError ? error.cause : undefined;
        const requestedMs = requestedWaitMs(cause);
        if (
          (cause instanceof ApiNetworkError || requestedMs !== null) &&
          !this.disposed
        ) {
          this.waitToRetry(requestedMs, () => {
            if (
              this.state.status === 'anonymous' &&
              this.state.pendingMfa === null &&
              this.accessToken === null
            ) {
              void this.initialize();
            }
          });
        }
        return null;
      } finally {
        this.initializePromise = null;
      }
    };
    this.initializePromise = run();
    return this.initializePromise;
  }

  /**
   * The startup refresh, run again for as long as the server asks it to wait.
   *
   * @returns What the refresh answered.
   * @throws RefreshOvertakenError when a sign-in, a sign-out or `dispose` ended
   *   the wait.
   */
  private async refreshAtStartup(): Promise<RefreshOutcome> {
    for (;;) {
      try {
        return await this.performRefresh({ startup: true });
      } catch (error) {
        if (!(error instanceof RefreshDeferredError)) {
          throw error;
        }
        await new Promise<void>((resolve, reject) => {
          this.waitToRetry(error.delayMs, resolve, () => {
            reject(new RefreshOvertakenError());
          });
        });
      }
    }
  }

  /**
   * Refreshes the access token, sharing one in-flight request: the promise is
   * stored before it is awaited, so a caller arriving mid-request joins it
   * rather than starting a second rotation. Resolves to null when the session is
   * gone rather than rejecting, and when a different account holds the session.
   * While the server has asked refreshes to wait it resolves to null without a
   * request, and the session stays. After a sign-out it resolves to null without
   * a request.
   *
   * @returns The new access token, or null when the session has ended.
   */
  async refresh(): Promise<string | null> {
    if (this.refreshInFlight !== null) {
      return this.refreshInFlight;
    }
    if (this.refreshPaused || this.signedOut) {
      return null;
    }
    const accountId = this.accountId;
    const run = async (): Promise<string | null> => {
      try {
        const outcome = await this.performRefresh({ startup: false });
        return outcome.token;
      } catch (error) {
        return error instanceof RefreshOvertakenError
          ? this.tokenFor(accountId)
          : null;
      } finally {
        this.refreshInFlight = null;
      }
    };
    this.refreshInFlight = run();
    return this.refreshInFlight;
  }

  /**
   * One actual call to the refresh endpoint. Separate from `refresh` so
   * `initialize` can distinguish a startup refresh, which must not fire
   * `onSessionEnded`, from a mid session one, which must.
   *
   * @param opts - Whether this is the startup refresh.
   * @returns The new access token and the user and boot data the body
   *   embedded, still unparsed.
   * @throws AuthSessionEndedError when the session could not be refreshed or was
   *   still to be signed out, or the failure itself while a mid-session refresh
   *   waits to run again.
   */
  private async performRefresh(opts: {
    startup: boolean;
  }): Promise<RefreshOutcome> {
    if (this.accountChange !== null) {
      throw this.accountChange;
    }
    const epoch = this.sessionEpoch;
    try {
      const response = await this.client.post(this.paths.refresh, undefined, {
        parse: parseTokenResponse,
        retries: 0,
      });
      this.assertNotOvertaken(epoch);
      const token = response.data.access_token;
      if (typeof token !== 'string' || token === '') {
        throw new AuthSessionEndedError({
          message: 'The refresh response carried no access token.',
          reason: 'refresh-failed',
        });
      }
      if (await this.mayAdopt(token, epoch, opts.startup)) {
        const expiresIn =
          typeof response.data.expires_in === 'number'
            ? response.data.expires_in
            : undefined;
        this.adoptRenewal(token, expiresIn);
        if (this.holdingSession) {
          this.holdingSession = false;
          this.setState({ hasAccessToken: true, error: null });
        }
        return {
          token,
          user: response.data.user,
          boot: response.data.boot,
          epoch,
        };
      }
    } catch (error) {
      if (this.signedOut && error instanceof AuthSessionEndedError) {
        throw error;
      }
      this.assertNotOvertaken(epoch);
      if (error instanceof ApiError && error.isUnauthorized) {
        this.forgetOwedSignOut();
      }
      const owed = readOwedSignOut(this.client.baseUrl) !== null;
      const requestedMs = requestedWaitMs(error);
      if (opts.startup) {
        if (owed) {
          this.setState({ signOutUnconfirmed: true });
        } else if (requestedMs !== null && !this.disposed) {
          throw new RefreshDeferredError(requestedMs);
        }
      } else if (
        error instanceof Error &&
        (requestedMs !== null || error instanceof ApiNetworkError) &&
        this.state.status === 'authenticated'
      ) {
        this.holdSession(error, requestedMs);
        throw error;
      }
      const code = getAuthErrorCode(error);
      const ended = new AuthSessionEndedError({
        message:
          error instanceof Error
            ? error.message
            : 'The session could not be refreshed.',
        code,
        reason: isAccountUnknown(error)
          ? 'account-unknown'
          : opts.startup
            ? 'no-session'
            : 'refresh-failed',
        cause: error,
      });
      this.endSession(ended, {
        notify: !opts.startup,
        recordError: !(error instanceof ApiError && error.isUnauthorized),
        recordEnding: !opts.startup,
      });
      throw ended;
    }
    return this.performRefresh(opts);
  }

  /**
   * The status to return to once a call that changed no session is over.
   *
   * @returns `'authenticated'` with a token, `'loading'` while the session of
   *   this page load is still being checked, and `'anonymous'` otherwise.
   */
  private restingStatus(): AuthStatus {
    if (this.accessToken !== null) {
      return 'authenticated';
    }
    return this.initializePromise === null || this.state.signOutUnconfirmed
      ? 'anonymous'
      : 'loading';
  }

  /**
   * Whether the session an operation started under has since been replaced by a
   * sign-in, a sign-out or a change of account.
   *
   * @param epoch - The session epoch when the operation started.
   * @returns True when its answer no longer applies.
   */
  private hasMovedOn(epoch: number): boolean {
    return this.accountChange !== null || epoch !== this.sessionEpoch;
  }

  /**
   * Stops a refresh whose answer no longer applies.
   *
   * @param epoch - The session epoch when the refresh started.
   * @throws AuthSessionEndedError when the account changed since.
   * @throws RefreshOvertakenError when a sign-in or sign-out happened since.
   */
  private assertNotOvertaken(epoch: number): void {
    if (this.accountChange !== null) {
      throw this.accountChange;
    }
    if (epoch !== this.sessionEpoch) {
      throw new RefreshOvertakenError();
    }
  }

  /**
   * Clears the session and, unless suppressed, notifies `onSessionEnded` and
   * records the ending in `sessionEnded`. `recordEnding` is separate from
   * `recordError`, so an ordinary 401 expiry reaches a React subscriber while
   * leaving `error` null as it always has, and separate from `notify`, so a
   * password reset that ended every session elsewhere still shows up in state.
   *
   * @param error - The error that ended the session.
   * @param opts - Whether to notify, and whether to record the error and the
   *   ending.
   */
  private endSession(
    error: AuthSessionEndedError,
    opts: { notify: boolean; recordError: boolean; recordEnding?: boolean }
  ): void {
    this.clearToken();
    if (error.reason === 'logged-out' || error.reason === 'account-unknown') {
      this.sessionEpoch += 1;
      this.accountId = null;
      this.sessionId = null;
    }
    this.setState({
      status: 'anonymous',
      user: null,
      hasAccessToken: false,
      error: opts.recordError ? error : null,
      sessionEnded: opts.recordEnding === false ? null : error,
      pendingMfa: null,
    });
    if (opts.notify) {
      this.options.onSessionEnded?.(error);
    }
  }

  /**
   * Signs in with a password. Resolves to `{ mfaRequired: true, ticket, factors }`
   * when the account needs a second factor, which is a successful outcome to
   * finish with `completeTotp`. A failed login rejects, so the form can render
   * the reason.
   *
   * @param credentials - The email and password.
   * @returns The login outcome.
   */
  async login(credentials: PasswordCredentials): Promise<LoginOutcome<TUser>> {
    return this.runTokenCall(this.paths.login, credentials);
  }

  /**
   * Registers an account. Returns whatever the register route answers.
   *
   * @param body - The registration body.
   * @returns The register route's answer.
   */
  async register(body: Record<string, unknown>): Promise<unknown> {
    const response = await this.client.post(this.paths.register, body);
    return response.data;
  }

  /**
   * Registers an account and adopts the session when the route issues one, for a
   * backend on `unverified_sessions`. No refresh is spent, since the response
   * already holds the token. A refused registration rejects, so the form can
   * render the reason.
   *
   * @param body - The registration body.
   * @returns The sign-up outcome.
   */
  async signUp(body: Record<string, unknown>): Promise<SignUpOutcome<TUser>> {
    const response = await this.postSignIn(this.paths.register, body);
    const data = response.data;
    const token = data.access_token;
    if (typeof token !== 'string' || token === '') {
      return { signedIn: false };
    }
    const expiresIn =
      typeof data.expires_in === 'number' ? data.expires_in : undefined;
    this.adoptSignIn(token, expiresIn);
    const user = await this.settleAuthenticated(
      data.user,
      data.boot,
      this.sessionEpoch
    );
    return { signedIn: true, user, expiresIn };
  }

  /**
   * Completes an MFA login with a TOTP code.
   *
   * @returns The login outcome.
   */
  async completeTotp(input: {
    ticket: string;
    code: string;
  }): Promise<LoginOutcome<TUser>> {
    return this.runTokenCall(this.paths.totp, {
      mfa_ticket: input.ticket,
      code: input.code,
    });
  }

  /**
   * Enrols a new passkey on the signed-in account. Both legs are one method
   * because the challenge between them is single use and spent by one attempt,
   * so a failed ceremony starts again from the options leg. `name` is the
   * settings-page label, which the server trims, caps and defaults.
   *
   * @example
   * ```ts
   * const outcome = await auth.registerPasskey({ name: 'MacBook Touch ID' });
   * if (outcome.ok) {
   *   setPasskeys((current) => [...current, outcome.passkey]);
   * } else if (outcome.reason !== 'cancelled') {
   *   setBanner(outcome.message);
   * }
   * ```
   * @returns The registration outcome.
   */
  async registerPasskey(
    input: { name?: string } = {}
  ): Promise<PasskeyRegistrationOutcome> {
    if (this.accessToken === null) {
      throw new AuthSessionEndedError({
        message: 'registerPasskey requires a signed in session.',
        reason: 'no-session',
      });
    }
    try {
      const webAuthn = this.requireWebAuthn();
      const challenge = await this.passkeyChallenge(
        this.paths.passkeyRegisterOptions,
        {},
        { headers: this.authorizationHeader() }
      );
      const created = await webAuthn.create({
        publicKey: parseCreationOptions(challenge.publicKey),
      });
      const body: Record<string, unknown> = {
        challenge_id: challenge.challengeId,
        credential: credentialToJSON(created),
      };
      if (input.name !== undefined) {
        body['name'] = input.name;
      }
      const response = await this.client.post(
        this.paths.passkeyRegisterVerify,
        body,
        { retries: 0, headers: this.authorizationHeader() }
      );
      const record = readField(response.data, 'passkey');
      const passkey = parsePasskey(record);
      if (passkey === null) {
        throw new Error(
          'The passkey registration response carried no passkey.'
        );
      }
      return { ok: true, passkey };
    } catch (error) {
      return this.settlePasskeyRefusal(error, REGISTER_REASONS);
    }
  }

  /**
   * Signs in with a passkey. Omit `email` for the discoverable flow; pass one
   * when the form already collected an address. An unknown address answers
   * identically to a known one, so this cannot be used to find accounts.
   * Resolves to an `mfa-required` outcome when the authenticator reported no
   * user verification and the account has TOTP, to be finished with
   * `completeTotp`. `mediation: 'conditional'` uses the autofill dropdown.
   *
   * A browser that will not run the ceremony answers `unsupported` rather than
   * throwing, and a conditional ceremony answers it for every browser-side
   * rejection, so an autofill sign-in armed on mount needs no `.catch` and
   * leaves `state.error` untouched.
   *
   * @example
   * ```ts
   * const outcome = await auth.signInWithPasskey();
   * if (!outcome.ok) {
   *   if (outcome.reason !== 'cancelled' && outcome.reason !== 'unsupported') {
   *     setBanner(outcome.message);
   *   }
   * } else if (outcome.kind === 'mfa-required') {
   *   setPendingTicket(outcome.ticket);
   * } else {
   *   navigate('/');
   * }
   * ```
   * @returns The login outcome.
   */
  async signInWithPasskey(
    input: {
      email?: string;
      mediation?: 'silent' | 'optional' | 'conditional' | 'required';
      signal?: AbortSignal;
    } = {}
  ): Promise<PasskeySignInOutcome> {
    const conditional = input.mediation === 'conditional';
    let ceremony = false;
    try {
      const webAuthn = this.requireWebAuthn();
      const challenge = await this.passkeyChallenge(
        this.paths.passkeyLoginOptions,
        input.email === undefined ? {} : { email: input.email }
      );
      const request: Record<string, unknown> = {
        publicKey: parseRequestOptions(challenge.publicKey),
      };
      if (input.mediation !== undefined) {
        request['mediation'] = input.mediation;
      }
      if (input.signal !== undefined) {
        request['signal'] = input.signal;
      }
      ceremony = true;
      const assertion = await webAuthn.get(request);
      ceremony = false;
      const outcome = await this.runTokenCall(this.paths.passkeyLoginVerify, {
        challenge_id: challenge.challengeId,
        credential: credentialToJSON(assertion),
      });
      return outcome.mfaRequired
        ? {
            ok: true,
            kind: 'mfa-required',
            ticket: outcome.ticket,
            factors: outcome.factors,
          }
        : {
            ok: true,
            kind: 'signed-in',
            user: outcome.user,
            expiresIn: outcome.expiresIn,
          };
    } catch (error) {
      return this.settlePasskeyRefusal(error, SIGN_IN_REASONS, {
        conditionalMediation: conditional && ceremony,
      });
    }
  }

  /**
   * Completes an MFA login with a passkey instead of a code, for a challenge
   * whose `factors` include {@link PASSKEY_FACTOR}. The options leg takes the
   * ticket without spending it, so a dismissed prompt leaves `pendingMfa` in
   * place for a retry or a fall back to `completeTotp`. The verify leg spends
   * the ticket whatever the answer, then stores the session exactly as
   * `completeTotp` does. A ticket that has expired or was spent answers
   * `ticket-invalid`, and the remedy is to sign in again.
   *
   * @example
   * ```ts
   * const outcome = await auth.completeMfaWithPasskey({ ticket });
   * if (outcome.ok) {
   *   navigate('/');
   * } else if (outcome.reason === 'no-passkeys') {
   *   setPrompt('code');
   * } else if (outcome.reason !== 'cancelled') {
   *   setBanner(outcome.message);
   * }
   * ```
   * @returns The login outcome.
   */
  async completeMfaWithPasskey(input: {
    ticket: string;
    signal?: AbortSignal;
  }): Promise<PasskeyMfaOutcome> {
    try {
      const webAuthn = this.requireWebAuthn();
      const challenge = await this.passkeyChallenge(
        this.paths.loginMfaPasskeyOptions,
        { mfa_ticket: input.ticket },
        { skipUnauthorizedHandling: true }
      );
      const request: Record<string, unknown> = {
        publicKey: parseRequestOptions(challenge.publicKey),
      };
      if (input.signal !== undefined) {
        request['signal'] = input.signal;
      }
      const assertion = await webAuthn.get(request);
      const outcome = await this.runTokenCall(
        this.paths.loginMfaPasskeyVerify,
        {
          mfa_ticket: input.ticket,
          challenge_id: challenge.challengeId,
          credential: credentialToJSON(assertion),
        },
        { skipUnauthorizedHandling: true }
      );
      if (outcome.mfaRequired) {
        throw new Error(
          'The login MFA passkey response asked for another factor.'
        );
      }
      return {
        ok: true,
        kind: 'signed-in',
        user: outcome.user,
        expiresIn: outcome.expiresIn,
      };
    } catch (error) {
      return this.settlePasskeyRefusal(error, PASSKEY_MFA_REASONS);
    }
  }

  /**
   * Every passkey on the signed-in account. The public key is not in the
   * response: a settings page has no use for it.
   *
   * @returns The passkey list outcome.
   */
  async listPasskeys(): Promise<PasskeyListOutcome> {
    try {
      const response = await this.client.get(this.paths.passkeys, {
        headers: this.authorizationHeader(),
      });
      return { ok: true, passkeys: parsePasskeys(response.data) };
    } catch (error) {
      return this.settlePasskeyRefusal(error, PASSKEY_LIST_REASONS);
    }
  }

  /**
   * Relabels one of the caller's own passkeys. The server trims and caps the
   * name and refuses an empty one with `name-required`, which is a form-field
   * error and so an outcome here.
   *
   * @param credentialId - The passkey's credential id.
   * @param name - The new label.
   * @returns The rename outcome.
   */
  async renamePasskey(
    credentialId: string,
    name: string
  ): Promise<PasskeyRenameOutcome> {
    try {
      const response = await this.client.patch(
        this.passkeyItemPath(credentialId),
        { name },
        { retries: 0, headers: this.authorizationHeader() }
      );
      const passkey = parsePasskey(readField(response.data, 'passkey'));
      if (passkey === null) {
        throw new Error('The passkey rename response carried no passkey.');
      }
      return { ok: true, passkey };
    } catch (error) {
      return this.settlePasskeyRefusal(error, RENAME_REASONS);
    }
  }

  /**
   * Removes one of the caller's own passkeys. Refused with `last-credential`
   * when it is the only one on an account with no password, which is an outcome
   * rather than a throw because the remedy is to set a password first.
   *
   * @param credentialId - The passkey's credential id.
   * @returns The delete outcome.
   */
  async deletePasskey(credentialId: string): Promise<PasskeyDeleteOutcome> {
    try {
      await this.client.delete(this.passkeyItemPath(credentialId), {
        retries: 0,
        headers: this.authorizationHeader(),
      });
      return { ok: true };
    } catch (error) {
      return this.settlePasskeyRefusal(error, DELETE_REASONS);
    }
  }

  /**
   * `<collection>/<credential id>`, the path the rename and the delete share.
   *
   * @param credentialId - The passkey's credential id.
   * @returns The item path.
   */
  private passkeyItemPath(credentialId: string): string {
    return `${this.paths.passkeys}/${encodeURIComponent(credentialId)}`;
  }

  /**
   * Posts an options leg and reads the challenge off it.
   *
   * @param path - The options route.
   * @param body - The options request body.
   * @returns The challenge.
   */
  private async passkeyChallenge(
    path: string,
    body: Record<string, unknown>,
    init: {
      headers?: Record<string, string>;
      skipUnauthorizedHandling?: boolean;
    } = {}
  ): Promise<PasskeyChallenge> {
    const response = await this.client.post(path, body, {
      retries: 0,
      ...init,
    });
    return parsePasskeyChallenge(response.data);
  }

  /**
   * Turns a thrown passkey error into a modelled refusal, or rethrows. A refusal
   * is not a session ending, so `status` goes back to what the token says, while
   * a 401 the client could not repair is left to throw. `options` carries what
   * the classifier cannot see from the error alone, namely whether the ceremony
   * was an autofill one.
   *
   * @param error - The thrown value.
   * @param reasons - The reasons the calling method models.
   * @param options - What the classifier needs to recognise browser-side
   *   refusals.
   * @returns The refusal.
   * @throws The original error when it is not a modelled refusal.
   */
  private settlePasskeyRefusal<TReason extends PasskeyRefusal['reason']>(
    error: unknown,
    reasons: ReadonlySet<TReason>,
    options: PasskeyClassifyOptions = {}
  ): Extract<PasskeyRefusal, { reason: TReason }> {
    const refused = classifyPasskeyError(error, reasons, options);
    this.setState({
      status: this.restingStatus(),
      hasAccessToken: this.accessToken !== null,
      error:
        refused === null
          ? error instanceof Error
            ? error
            : new Error(String(error))
          : null,
    });
    if (refused === null) {
      throw error;
    }
    return refused;
  }

  /**
   * The URL to send the browser to for an OAuth login or link. A builder rather
   * than a call, since the start route answers with a cross-origin redirect that
   * script cannot follow, and an `href` is what a provider button wants. `mode`
   * is recorded on the server-side state row, so a login callback cannot be
   * steered into an attach; use {@link linkOAuthProvider} for the link flow,
   * which needs a bearer token a navigation will not carry.
   *
   * @param provider - The provider id.
   * @param options - Login or link mode and the return path.
   * @example
   * ```tsx
   * <a href={auth.oauthStartUrl('google', { returnTo: '/dashboard' })}>
   *   Sign in with Google
   * </a>
   * ```
   * @returns The start URL.
   */
  oauthStartUrl(provider: string, options: OAuthStartOptions = {}): string {
    const query = new URLSearchParams();
    if (options.returnTo !== undefined) {
      query.set('return_to', options.returnTo);
    }
    if (options.mode !== undefined) {
      query.set('mode', options.mode);
    }
    if (options.redirectUri !== undefined) {
      query.set('redirect_uri', options.redirectUri);
    }
    const suffix = query.toString();
    const base = this.client.baseUrl;
    const path = `${this.paths.oauthStart}/${encodeURIComponent(provider)}/start`;
    return `${base}${path}${suffix === '' ? '' : `?${suffix}`}`;
  }

  /**
   * Starts an OAuth login or link with a full page redirect. {@link oauthStartUrl}
   * plus the navigation, for a caller driving the flow from a button. Returns
   * void, because the page is leaving.
   *
   * @param provider - The provider id.
   * @param options - Login or link mode and the return path.
   */
  startOAuth(provider: string, options: OAuthStartOptions = {}): void {
    const url = this.oauthStartUrl(provider, options);
    const navigate =
      this.options.navigate ??
      ((target: string) => {
        globalThis.location.assign(target);
      });
    navigate(url);
  }

  /**
   * Starts a link for the signed-in caller, returning the URL to send them to.
   * JSON rather than a redirect, because this route is called with an
   * `Authorization` header that `fetch` would drop on a redirect. The subject
   * comes from the verified token claims, never from the body.
   *
   * @param provider - The provider id.
   * @param options - The return path.
   * @example
   * ```ts
   * const outcome = await auth.linkOAuthProvider('github', {
   *   returnTo: '/settings/security',
   * });
   * if (outcome.ok) {
   *   window.location.assign(outcome.authorizationUrl);
   * } else {
   *   setBanner(outcome.message);
   * }
   * ```
   * @returns The link outcome.
   */
  async linkOAuthProvider(
    provider: string,
    options: Omit<OAuthStartOptions, 'mode'> = {}
  ): Promise<OAuthLinkOutcome> {
    const body: Record<string, unknown> = {};
    if (options.returnTo !== undefined) {
      body['return_to'] = options.returnTo;
    }
    if (options.redirectUri !== undefined) {
      body['redirect_uri'] = options.redirectUri;
    }
    try {
      const response = await this.client.post(
        this.oauthLinkPath(provider),
        body,
        { retries: 0, headers: this.authorizationHeader() }
      );
      const url = readField(response.data, 'authorization_url');
      return {
        ok: true,
        authorizationUrl: typeof url === 'string' ? url : '',
      };
    } catch (error) {
      return this.settleOAuthRefusal(error, LINK_REASONS);
    }
  }

  /**
   * Every provider currently attached to the signed-in account. The provider
   * subject is not in the response, since echoing another system's identifier
   * into a body is how it ends up in a log.
   *
   * @returns The links outcome.
   */
  async listOAuthLinks(): Promise<OAuthLinksOutcome> {
    try {
      const response = await this.client.get(this.paths.oauthLinks, {
        headers: this.authorizationHeader(),
      });
      return { ok: true, links: parseOAuthLinks(response.data) };
    } catch (error) {
      return this.settleOAuthRefusal(error, LIST_REASONS);
    }
  }

  /**
   * Detaches a provider, unless it is the last way into the account. Refused
   * with `last-sign-in-method`, a named outcome rather than a throw because the
   * remedy is to set a password first: removing the last method locks the user
   * out permanently.
   *
   * @param provider - The provider id.
   * @returns The unlink outcome.
   */
  async unlinkOAuthProvider(provider: string): Promise<OAuthUnlinkOutcome> {
    try {
      await this.client.delete(this.oauthLinkPath(provider), {
        retries: 0,
        headers: this.authorizationHeader(),
      });
      return { ok: true };
    } catch (error) {
      return this.settleOAuthRefusal(error, UNLINK_REASONS);
    }
  }

  /**
   * `<prefix>/<provider>/link`, the path the attach and the detach share.
   *
   * @param provider - The provider id.
   * @returns The link path.
   */
  private oauthLinkPath(provider: string): string {
    return `${this.paths.oauthStart}/${encodeURIComponent(provider)}/link`;
  }

  /**
   * Turns a thrown OAuth error into a modelled refusal, or rethrows. A refusal is
   * not a session ending, so `status` goes back to what the token says, while a
   * 401 the client could not repair is left to throw.
   *
   * @param error - The thrown value.
   * @param reasons - The reasons the calling method models.
   * @returns The refusal.
   * @throws The original error when it is not a modelled refusal.
   */
  private settleOAuthRefusal<TReason extends OAuthRefusal['reason']>(
    error: unknown,
    reasons: ReadonlySet<TReason>
  ): Extract<OAuthRefusal, { reason: TReason }> {
    const refused = classifyOAuthError(error, reasons);
    this.setState({
      status: this.restingStatus(),
      hasAccessToken: this.accessToken !== null,
      error:
        refused === null
          ? error instanceof Error
            ? error
            : new Error(String(error))
          : null,
    });
    if (refused === null) {
      throw error;
    }
    return refused;
  }

  /**
   * Signs out. Asks the backend to end the session and clear the cookie, then
   * clears memory whether or not it could, and fires `onSessionEnded` exactly
   * once. No refresh is sent afterwards until a sign-in or a reload. After a
   * change of account nothing is sent, since the cookie then belongs to the other
   * account's session.
   *
   * The sign-out is remembered on this device by its session id from before the
   * request is sent until the server confirms it, so a reload in between does not
   * undo it. An aborted request leaves what was remembered before. While one is
   * remembered, the next page load ends that session instead of restoring it. It
   * does not end the account's other sessions when `everywhere` failed.
   * Only when the server answers that the same request may be sent again is it
   * repeated from this page, a few times and only where Web Locks keep it apart
   * from a sign-in in another tab.
   *
   * @param options - Whether to end every session of the account.
   * @returns What the server said, without waiting for a repeat.
   */
  async logout(
    options: { everywhere?: boolean } = {}
  ): Promise<SignOutOutcome> {
    const everywhere = options.everywhere === true;
    const token = this.accessToken ?? this.owedToken;
    const sessionId = readSessionId(token) ?? this.sessionId;
    this.cancelRetryHold();
    this.cancelOwedRepeat();
    this.setState({ status: 'loading', error: null });
    const keeps = this.accountChange === null && sessionId !== null;
    const settleMarker = keeps
      ? beginOwedSignOut(this.client.baseUrl, sessionId)
      : null;
    this.signingOut = true;
    const answer: SignOutAnswer | null =
      this.accountChange === null
        ? await this.sendSignOut(
            everywhere ? this.paths.logoutAll : this.paths.logout,
            token
          )
        : null;
    const outcome: SignOutOutcome =
      answer === null || answer.kind === 'failed' ? 'unconfirmed' : answer.kind;
    if (answer !== null && answer.kind !== 'failed') {
      clearOwedSignOut(this.client.baseUrl);
    } else if (answer !== null) {
      settleMarker?.(answer);
    }
    this.signingOut = false;
    this.signedOut = true;
    this.setState({ signOutUnconfirmed: outcome === 'unconfirmed' });
    this.endSession(
      new AuthSessionEndedError({
        message: 'Signed out.',
        reason: 'logged-out',
      }),
      { notify: true, recordError: false }
    );
    if (answer?.kind === 'failed' && answer.repeatable && !everywhere) {
      this.repeatSignOut(token, answer.waitMs, 0);
    }
    return outcome;
  }

  /**
   * Sends one sign-out request.
   *
   * @param path - The sign-out route.
   * @param token - The token naming the session, or null for none.
   * @param signal - Abandons the request.
   * @returns What came back. It never rejects.
   */
  private async sendSignOut(
    path: string,
    token: string | null,
    signal?: AbortSignal
  ): Promise<SignOutAnswer> {
    try {
      const response = await this.client.post(path, undefined, {
        retries: 0,
        headers: token === null ? {} : { authorization: `Bearer ${token}` },
        ...(signal === undefined ? {} : { signal }),
      });
      return {
        kind:
          readField(response.data, 'partial') === true
            ? 'partial'
            : 'confirmed',
      };
    } catch (error) {
      return signOutFailure(error);
    }
  }

  /**
   * Sends the sign-out this device still owes, holding the lock a sign-in takes
   * over. The marker is read again just before sending.
   *
   * @param token - A token of the session to end.
   * @param needsLock - Whether to send nothing where the lock cannot be had.
   * @param accept - Whether the marker still asks for this request.
   * @returns What came back, or null when nothing was sent because the marker is
   *   gone or has changed.
   */
  private async sendOwedSignOut(
    token: string,
    needsLock: boolean,
    accept: (owed: OwedSignOut) => boolean
  ): Promise<SignOutAnswer | null> {
    const baseUrl = this.client.baseUrl;
    const request = new AbortController();
    this.owedRequest = request;
    const answer = await withSignOutLock(baseUrl, needsLock, async (signal) => {
      signal.addEventListener('abort', () => {
        request.abort();
      });
      const owed = readOwedSignOut(baseUrl);
      if (owed === null || request.signal.aborted || !accept(owed)) {
        return null;
      }
      const sent = await this.sendSignOut(
        this.paths.logout,
        token,
        request.signal
      );
      if (sent.kind !== 'failed') {
        clearOwedSignOut(baseUrl);
      } else if (sent.repeatable && !owed.repeatable) {
        saveOwedSignOut(baseUrl, { ...owed, repeatable: true });
      }
      return sent;
    });
    if (this.owedRequest === request) {
      this.owedRequest = null;
    }
    return answer;
  }

  /**
   * Sends an incomplete sign-out again after a wait, with the same token. It
   * stops once the server confirms it, a sign-in succeeds in any tab, the page
   * goes away or the few tries are used. It never starts without Web Locks.
   *
   * @param token - The token of the session to end, or null for none.
   * @param waitMs - The wait the server asked for.
   * @param attempt - How many repeats were sent before.
   */
  private repeatSignOut(
    token: string | null,
    waitMs: number,
    attempt: number
  ): void {
    const leastMs = SIGN_OUT_REPEAT_MS[attempt];
    const sessionId = readOwedSignOut(this.client.baseUrl)?.sessionId;
    if (
      token === null ||
      leastMs === undefined ||
      sessionId === undefined ||
      waitMs > MAX_SIGN_OUT_WAIT_MS ||
      this.disposed ||
      !canLockSignOut()
    ) {
      this.owedToken = null;
      return;
    }
    this.owedToken = token;
    const send = async (): Promise<void> => {
      this.owedTimer = null;
      const answer = await this.sendOwedSignOut(
        token,
        true,
        (owed) => owed.repeatable && owed.sessionId === sessionId
      );
      if (this.owedToken !== token) {
        return;
      }
      if (answer?.kind === 'failed') {
        this.repeatSignOut(token, answer.waitMs, attempt + 1);
        return;
      }
      this.owedToken = null;
      if (answer !== null) {
        this.setState({ signOutUnconfirmed: false });
      }
    };
    const setTimeoutImpl = this.options.setTimeoutImpl ?? setGlobalTimeout;
    this.owedTimer = setTimeoutImpl(
      () => {
        void send();
      },
      Math.max(leastMs, waitMs)
    );
  }

  /** Stops repeating an owed sign-out and drops the token it was sent with. */
  private cancelOwedRepeat(): void {
    this.owedToken = null;
    this.owedRequest?.abort();
    this.owedRequest = null;
    if (this.owedTimer !== null) {
      const clearTimeoutImpl =
        this.options.clearTimeoutImpl ?? clearGlobalTimeout;
      clearTimeoutImpl(this.owedTimer);
      this.owedTimer = null;
    }
  }

  /** Forgets an owed sign-out the browser's session no longer depends on. */
  private forgetOwedSignOut(): void {
    this.cancelOwedRepeat();
    clearOwedSignOut(this.client.baseUrl);
    if (this.state.signOutUnconfirmed) {
      this.setState({ signOutUnconfirmed: false });
    }
  }

  /**
   * Checks a refreshed token against the sign-out this device still owes, before
   * anything else sees it. A token of another session settles the matter. A token
   * of the signed-out session, or one that names no session, is used once to end
   * it and dropped. While `logout` is running here it ends the session itself, so
   * the token is left to it.
   *
   * @param token - The refreshed token.
   * @param epoch - The session epoch the refresh ran in.
   * @param startup - Whether this is the startup refresh.
   * @returns True to adopt the token, or false to refresh again because a sign-in
   *   or another tab settled the sign-out first.
   * @throws AuthSessionEndedError once the client is signed out.
   * @throws RefreshOvertakenError when a sign-in happened meanwhile.
   */
  private async mayAdopt(
    token: string,
    epoch: number,
    startup: boolean
  ): Promise<boolean> {
    const owed = readOwedSignOut(this.client.baseUrl);
    if (owed === null || this.signingOut) {
      return true;
    }
    const sessionId = readSessionId(token);
    if (sessionId !== null && sessionId !== owed.sessionId) {
      this.forgetOwedSignOut();
      return true;
    }
    const answer = await this.sendOwedSignOut(
      token,
      false,
      (current) => current.sessionId === owed.sessionId
    );
    this.assertNotOvertaken(epoch);
    if (answer === null) {
      return false;
    }
    const unnamed = readSubject(token) === null;
    const ended = unnamed
      ? accountUnknownError()
      : new AuthSessionEndedError({
          message: 'Signed out.',
          reason: 'logged-out',
        });
    this.signedOut = true;
    this.setState({ signOutUnconfirmed: answer.kind === 'failed' });
    this.endSession(ended, {
      notify: !startup,
      recordError: unnamed,
      recordEnding: !startup,
    });
    if (answer.kind === 'failed' && answer.repeatable) {
      this.repeatSignOut(token, answer.waitMs, 0);
    }
    throw ended;
  }

  /**
   * Asks the backend to mail a verification link. Anonymous and keyed by
   * address, since the user who needs it has no session. It resolves the same
   * way whatever the address is, so a caller must not try to tell an unknown
   * address from a known one. Returns `ok: false` only for a rate limit or a
   * deployment with no sender.
   *
   * @returns The request outcome.
   */
  async requestEmailVerification(input: {
    email: string;
  }): Promise<EmailRequestOutcome> {
    return this.runEmailRequest(this.paths.verifyEmail, input.email);
  }

  /**
   * Confirms a verification link and marks the address verified. Anonymous, and
   * a POST, so a mail scanner following the link cannot spend the token.
   * Unknown, expired, spent and wrong-purpose tokens are one `invalid-link`
   * outcome, because the difference is information about somebody else's token.
   *
   * @returns The confirmation outcome.
   */
  async confirmEmailVerification(input: {
    token: string;
  }): Promise<EmailVerificationOutcome> {
    try {
      const response = await this.client.post(
        this.paths.verifyEmailConfirm,
        { token: input.token },
        { retries: 0 }
      );
      const userId = readField(response.data, 'user_id');
      return { ok: true, userId: typeof userId === 'string' ? userId : null };
    } catch (error) {
      const refused = classifyLinkError(error, CONFIRM_LINK_REASONS);
      if (refused === null) {
        throw error;
      }
      return refused;
    }
  }

  /**
   * Asks the backend to mail a password reset link. Answers identically whether
   * or not the address has an account; render the server's `detail` rather than
   * a local sentence.
   *
   * @returns The request outcome.
   */
  async requestPasswordReset(input: {
    email: string;
  }): Promise<EmailRequestOutcome> {
    return this.runEmailRequest(this.paths.passwordReset, input.email);
  }

  /**
   * Spends a reset link and sets a new password. Every session for the account
   * is revoked, this browser's included, so the client drops its own token and
   * the user signs in again. When this client held a session, the reset ends it
   * like a logout does, `onSessionEnded` included, so the product clears what it
   * cached for that session. Three refusals, because the remedies differ:
   * `invalid-link`, `password-rejected` and `rate-limited`. `familyIds` is an
   * exact-revocation seam almost no caller has.
   *
   * @returns The confirmation outcome.
   */
  async confirmPasswordReset(input: {
    token: string;
    newPassword: string;
    familyIds?: string[];
  }): Promise<PasswordResetOutcome> {
    const body: Record<string, unknown> = {
      token: input.token,
      new_password: input.newPassword,
    };
    if (input.familyIds !== undefined) {
      body['family_ids'] = input.familyIds;
    }
    const heldSession = this.getAccessToken() !== null;
    try {
      await this.client.post(this.paths.passwordResetConfirm, body, {
        retries: 0,
      });
      this.endSession(
        new AuthSessionEndedError({
          message: 'The password was reset and every session was ended.',
          reason: 'logged-out',
        }),
        { notify: heldSession, recordError: false }
      );
      return { ok: true };
    } catch (error) {
      const refused = classifyLinkError(error, RESET_CONFIRM_REASONS);
      if (refused === null) {
        throw error;
      }
      return refused;
    }
  }

  /**
   * The shared body of the two request routes. Written once because the two are
   * the same shape by design, and because one implementation is one place to
   * check that neither leaks whether the address exists.
   *
   * @param path - The request route.
   * @param email - The address to mail.
   * @returns The request outcome.
   */
  private async runEmailRequest(
    path: string,
    email: string
  ): Promise<EmailRequestOutcome> {
    try {
      const response = await this.client.post(path, { email }, { retries: 0 });
      const detail = readField(response.data, 'detail');
      return {
        ok: true,
        detail: typeof detail === 'string' ? detail : undefined,
      };
    } catch (error) {
      const refused = classifyLinkError(error, EMAIL_REQUEST_REASONS);
      if (refused === null) {
        throw error;
      }
      return refused;
    }
  }

  /**
   * The signed-in user's live sessions, most recently active first, with the
   * one making the call marked `current`. An unexpected body is an empty list.
   *
   * @returns The session list outcome.
   */
  async listSessions(): Promise<SessionListOutcome> {
    const response = await this.client.get(this.paths.sessions, {
      headers: this.authorizationHeader(),
    });
    return { ok: true, sessions: parseAccountSessions(response.data) };
  }

  /**
   * Signs one of the caller's other sessions out. An id that is not one of
   * theirs is `not-found`, and the calling session is `current-session`, since
   * {@link logout} is how that one ends.
   *
   * @param sessionId - The session to sign out.
   * @returns The revoke outcome.
   */
  async revokeSession(sessionId: string): Promise<SessionRevokeOutcome> {
    try {
      await this.client.delete(
        `${this.paths.sessions}/${encodeURIComponent(sessionId)}`,
        { retries: 0, headers: this.authorizationHeader() }
      );
      return { ok: true };
    } catch (error) {
      return this.settleRefusal(
        error,
        classifyAccountError(error, SESSION_REVOKE_REASONS)
      );
    }
  }

  /**
   * Signs every one of the caller's sessions out except the one making the
   * call, which keeps its token and cookie. Resolves to how many ended.
   *
   * @returns The revoke outcome.
   */
  async revokeOtherSessions(): Promise<SessionRevokeOthersOutcome> {
    const response = await this.client.post(
      this.paths.sessionsRevokeOthers,
      undefined,
      { retries: 0, headers: this.authorizationHeader() }
    );
    const revoked = readField(response.data, 'revoked');
    return {
      ok: true,
      revoked:
        typeof revoked === 'number' && Number.isFinite(revoked) ? revoked : 0,
    };
  }

  /**
   * Asks the backend to mail a confirmation link to a new sign-in address.
   * Nothing changes until the link is confirmed. A sign-in older than the
   * server's window answers `step-up-required`: step up, then call again.
   *
   * @returns The request outcome.
   */
  async requestEmailChange(input: {
    email: string;
  }): Promise<EmailChangeRequestOutcome> {
    try {
      await this.client.post(
        this.paths.emailChange,
        { email: input.email },
        { retries: 0, headers: this.authorizationHeader() }
      );
      return { ok: true };
    } catch (error) {
      return this.settleRefusal(
        error,
        classifyAccountError(error, EMAIL_CHANGE_REQUEST_REASONS)
      );
    }
  }

  /**
   * Spends an email change link from the new mailbox. Anonymous, since the link
   * may be opened in another browser, and a POST so a mail scanner cannot spend
   * it. Every other session ends; this one keeps its token until its next
   * refresh shows whether its own session survived.
   *
   * @returns The confirmation outcome.
   */
  async confirmEmailChange(input: {
    token: string;
  }): Promise<EmailChangeConfirmOutcome> {
    try {
      await this.client.post(
        this.paths.emailChangeConfirm,
        { token: input.token },
        { retries: 0 }
      );
      return { ok: true };
    } catch (error) {
      const refused = classifyAccountError(error, EMAIL_CHANGE_CONFIRM_REASONS);
      if (refused === null) {
        throw error;
      }
      return refused;
    }
  }

  /**
   * Starts a TOTP enrolment and returns the seed, once. The factor is written
   * inactive, so it gates nothing until {@link activateTotp} sees a correct
   * code. Calling again replaces a pending enrolment with a new seed; an account
   * with an active factor is refused with `already-enabled`, and the path to
   * replacing one is disable then enrol. Render `provisioningUri` as a QR code
   * and `secret` as the typed fallback.
   *
   * @returns The enrolment outcome.
   */
  async enrolTotp(): Promise<TotpEnrolmentOutcome> {
    return this.runMfaCall(
      this.paths.totpEnrol,
      {},
      ENROL_REASONS,
      (data: unknown) => ({
        ok: true as const,
        secret: stringField(data, 'secret'),
        provisioningUri: stringField(data, 'provisioning_uri'),
      })
    );
  }

  /**
   * Activates a pending enrolment with its first correct code, returning the
   * recovery codes the server issues with it. They are shown exactly once, since
   * the server stores only their hashes, and the code just used cannot be
   * replayed as a login code.
   *
   * @returns The activation outcome.
   */
  async activateTotp(input: { code: string }): Promise<TotpActivationOutcome> {
    return this.runMfaCall(
      this.paths.totpActivate,
      { code: input.code },
      ACTIVATE_REASONS,
      (data: unknown) => ({
        ok: true as const,
        recoveryCodes: asStringArray(readField(data, 'recovery_codes')),
      })
    );
  }

  /**
   * Removes the factor and every recovery code with it, since codes left behind
   * satisfy a factor the user believes is gone. Requires a current TOTP code or
   * an unspent recovery code, because turning the second factor off is what a
   * stolen access token would most want. A bad code comes back as
   * `invalid-code`.
   *
   * @returns The disable outcome.
   */
  async disableTotp(input: { code: string }): Promise<TotpDisableOutcome> {
    return this.runMfaCall(
      this.paths.totpDisable,
      { code: input.code },
      CODE_REASONS,
      () => ({ ok: true as const })
    );
  }

  /**
   * Replaces every recovery code with a fresh set, returned once. The old set is
   * deleted first, which is the point of regenerating after a lost printout.
   * Requires a code for the same reason {@link disableTotp} does.
   *
   * @returns The regeneration outcome.
   */
  async regenerateRecoveryCodes(input: {
    code: string;
  }): Promise<RecoveryCodesOutcome> {
    return this.runMfaCall(
      this.paths.recoveryCodes,
      { code: input.code },
      CODE_REASONS,
      (data: unknown) => ({
        ok: true as const,
        recoveryCodes: asStringArray(readField(data, 'recovery_codes')),
      })
    );
  }

  /**
   * The `auth_time` claim of the access token held now, in epoch seconds: when
   * the person last proved who they are, which a step-up moves forward and a
   * plain refresh does not. Null with no token or no claim. Read unverified,
   * so it is a hint for the client and never a security decision.
   *
   * @returns The claim in epoch seconds, or null.
   */
  authTime(): number | null {
    return readAuthTime(this.accessToken);
  }

  /**
   * Whether the held token's `auth_time` is within `maxAgeSeconds` of `now`, in
   * epoch milliseconds. False with no token or no claim. For deciding to prompt
   * before a sensitive call; the server's `STEP_UP_REQUIRED` stays the authority.
   *
   * @param maxAgeSeconds - The longest acceptable age of the sign-in, in
   *   seconds.
   * @param now - The current time in epoch milliseconds.
   * @returns True when the sign-in is recent enough.
   */
  isRecentlyAuthenticated(
    maxAgeSeconds: number,
    now: number = Date.now()
  ): boolean {
    const authTime = this.authTime();
    if (authTime === null) {
      return false;
    }
    return now / 1000 - authTime <= maxAgeSeconds;
  }

  /**
   * Re-authenticates inside the current session for a fresher access token. Not
   * a second login: no refresh family is started and the cookie is untouched,
   * but the new token's `auth_time` and `amr` let a sensitive route assert on
   * freshness. The token is adopted into the in-memory store and the timer
   * re-armed, so it is not in the outcome. `code` takes a TOTP or recovery code,
   * which the server tells apart by shape; `password` takes the account
   * password and answers `invalid-password` when it is wrong.
   */
  async stepUp(input: { code: string }): Promise<StepUpOutcome>;
  async stepUp(input: { password: string }): Promise<PasswordStepUpOutcome>;
  async stepUp(
    input: { code: string } | { password: string }
  ): Promise<StepUpOutcome | PasswordStepUpOutcome>;
  async stepUp(
    input: { code: string } | { password: string }
  ): Promise<StepUpOutcome | PasswordStepUpOutcome> {
    if (this.accountChange !== null) {
      throw this.accountChange;
    }
    const epoch = this.sessionEpoch;
    this.setState({ status: 'loading', error: null });
    if ('password' in input) {
      try {
        return await this.runStepUp({ password: input.password }, epoch);
      } catch (error) {
        this.assertStepUpCurrent(epoch);
        return this.settleRefusal(error, classifyPasswordStepUpError(error));
      }
    }
    try {
      return await this.runStepUp({ code: input.code }, epoch);
    } catch (error) {
      this.assertStepUpCurrent(epoch);
      return this.settleMfaRefusal(error, CODE_REASONS);
    }
  }

  /**
   * Re-authenticates inside the current session with a passkey, for a product
   * that gates a sensitive action on a factor rather than on a typed code. The
   * same two legs and the same fresher token as {@link stepUp}: the options leg
   * is scoped to the signed-in caller and asks the authenticator to verify the
   * user, and the verify leg is the step-up route itself. Requires a session,
   * since the challenge is issued against the bearer token.
   *
   * An account with no passkey enrolled answers `no-passkeys`, which is an
   * outcome rather than a throw because the remedy is to offer `stepUp` with a
   * code instead.
   *
   * @example
   * ```ts
   * const outcome = await auth.stepUpWithPasskey();
   * if (outcome.ok) {
   *   await deleteAccount();
   * } else if (outcome.reason === 'no-passkeys') {
   *   setPrompt('code');
   * } else if (outcome.reason !== 'cancelled') {
   *   setBanner(outcome.message);
   * }
   * ```
   * @returns The step-up outcome.
   */
  async stepUpWithPasskey(
    input: { signal?: AbortSignal } = {}
  ): Promise<PasskeyStepUpOutcome> {
    if (this.accessToken === null) {
      throw new AuthSessionEndedError({
        message: 'stepUpWithPasskey requires a signed in session.',
        reason: 'no-session',
      });
    }
    const epoch = this.sessionEpoch;
    this.setState({ status: 'loading', error: null });
    try {
      const webAuthn = this.requireWebAuthn();
      const challenge = await this.passkeyChallenge(
        this.paths.stepUpPasskeyOptions,
        {},
        { headers: this.authorizationHeader() }
      );
      this.assertStepUpCurrent(epoch);
      const request: Record<string, unknown> = {
        publicKey: parseRequestOptions(challenge.publicKey),
      };
      if (input.signal !== undefined) {
        request['signal'] = input.signal;
      }
      const assertion = await webAuthn.get(request);
      this.assertStepUpCurrent(epoch);
      return await this.runStepUp(
        {
          challenge_id: challenge.challengeId,
          credential: credentialToJSON(assertion),
        },
        epoch
      );
    } catch (error) {
      this.assertStepUpCurrent(epoch);
      return this.settlePasskeyRefusal(error, PASSKEY_STEP_UP_REASONS);
    }
  }

  /**
   * The verify leg both step-up methods share: one post to the step-up route,
   * the token adopted into the in-memory store and the proactive timer
   * re-armed. Split out so the passkey path cannot drift from the code path,
   * and throwing rather than settling, because each caller classifies a refusal
   * against a reason set of its own.
   *
   * @param body - The step-up request body.
   * @param epoch - The session epoch when the step-up started.
   * @returns The verified step-up and the new token's lifetime.
   * @throws AuthSessionEndedError when the session it started in is gone.
   */
  private async runStepUp(
    body: Record<string, unknown>,
    epoch: number
  ): Promise<{ ok: true; expiresIn: number | undefined }> {
    const response = await this.client.post(this.paths.stepUp, body, {
      parse: parseTokenResponse,
      retries: 0,
      headers: this.authorizationHeader(),
      skipUnauthorizedHandling: true,
    });
    this.assertStepUpCurrent(epoch);
    const token = response.data.access_token;
    if (typeof token !== 'string' || token === '') {
      throw new AuthSessionEndedError({
        message: 'The step-up response carried no access token.',
        reason: 'refresh-failed',
      });
    }
    const expiresIn =
      typeof response.data.expires_in === 'number'
        ? response.data.expires_in
        : undefined;
    this.adoptRenewal(token, expiresIn);
    this.setState({
      status: 'authenticated',
      hasAccessToken: true,
      error: null,
    });
    return { ok: true, expiresIn };
  }

  /**
   * Stops a step-up whose session has since been replaced or ended, leaving the
   * current session and its state alone.
   *
   * @param epoch - The session epoch when the step-up started.
   * @throws AuthSessionEndedError when that session is no longer the current one.
   */
  private assertStepUpCurrent(epoch: number): void {
    if (this.accountChange !== null) {
      throw this.accountChange;
    }
    if (epoch !== this.sessionEpoch) {
      throw new AuthSessionEndedError({
        message: 'The session this step-up started in has ended.',
        reason: 'no-session',
      });
    }
  }

  /**
   * The shared body of the four MFA calls that are a plain post and a mapping.
   * `stepUp` is not routed through it, being the only one that adopts a token
   * and so has a success path of its own. A failure no reason models resolves
   * to `request-failed` rather than throwing, except the session and step-up
   * errors {@link classifyMfaRequestFailure} leaves to throw.
   *
   * @param path - The MFA route.
   * @param body - The request body.
   * @param reasons - The reasons the calling method models.
   * @param toOutcome - Maps the response body to the success outcome.
   * @returns The outcome.
   */
  private async runMfaCall<
    TOk extends { ok: true },
    TReason extends MfaRefusal['reason'],
  >(
    path: string,
    body: Record<string, unknown>,
    reasons: ReadonlySet<TReason>,
    toOutcome: (data: unknown) => TOk
  ): Promise<
    TOk | Extract<MfaRefusal, { reason: TReason }> | MfaRequestFailed
  > {
    try {
      const response = await this.client.post(path, body, {
        retries: 0,
        headers: this.authorizationHeader(),
      });
      return toOutcome(response.data);
    } catch (error) {
      return this.settleRefusal(
        error,
        classifyMfaError(error, reasons) ?? classifyMfaRequestFailure(error)
      );
    }
  }

  /**
   * Turns a thrown MFA error into a modelled refusal, or rethrows. A refusal is
   * not a session ending, so `status` goes back to what the token says and the
   * error is not parked in `state.error`, while a 401 the client could not
   * repair is left to throw.
   *
   * @param error - The thrown value.
   * @param reasons - The reasons the calling method models.
   * @returns The refusal.
   */
  private settleMfaRefusal<TReason extends MfaRefusal['reason']>(
    error: unknown,
    reasons: ReadonlySet<TReason>
  ): Extract<MfaRefusal, { reason: TReason }> {
    return this.settleRefusal(error, classifyMfaError(error, reasons));
  }

  /**
   * Settles a refusal already classified, or rethrows when `refused` is null,
   * restoring `status` to what the token says either way.
   *
   * @param error - The thrown value.
   * @param refused - The classified refusal, or null.
   * @returns The refusal.
   * @throws The original error when `refused` is null.
   */
  private settleRefusal<TRefusal>(
    error: unknown,
    refused: TRefusal | null
  ): TRefusal {
    this.setState({
      status: this.restingStatus(),
      hasAccessToken: this.accessToken !== null,
      error:
        refused === null
          ? error instanceof Error
            ? error
            : new Error(String(error))
          : null,
    });
    if (refused === null) {
      throw error;
    }
    return refused;
  }

  /**
   * Browser side of a desktop handoff: mints a single-use code for the signed-in
   * session, bound to the desktop app's challenge and scheme, and returns the
   * `<scheme>://auth/handoff?code=...` URL to open the app with. The code lives
   * about a minute, so open the URL straight away. Without a session it answers
   * `not-authenticated` without a request.
   *
   * @returns The mint outcome.
   */
  async mintDesktopHandoff(input: {
    codeChallenge: string;
    scheme: string;
  }): Promise<DesktopHandoffMintOutcome> {
    if (!isHandoffSchemeAllowed(input.scheme, this.handoffSchemes)) {
      return desktopHandoffRefusal(
        'scheme-not-allowed',
        'This app is not allowed to receive a sign-in handoff.'
      );
    }
    if (!isDesktopHandoffChallenge(input.codeChallenge)) {
      return desktopHandoffRefusal(
        'invalid-request',
        'The sign-in link from the app is malformed. Start again from the app.'
      );
    }
    if (this.accessToken === null) {
      return desktopHandoffRefusal('not-authenticated', 'Sign in first.');
    }
    const scheme = normaliseHandoffScheme(input.scheme);
    const minted = await this.requestHandoffCode(this.paths.desktopHandoff, {
      code_challenge: input.codeChallenge,
      code_challenge_method: DESKTOP_HANDOFF_CHALLENGE_METHOD,
      scheme,
    });
    if (!minted.ok) {
      return minted;
    }
    return {
      ...minted,
      callbackUrl: desktopHandoffCallbackUrl(
        scheme,
        minted.code,
        this.handoffSchemes
      ),
    };
  }

  /**
   * Posts a handoff mint request with the bearer and reads the code back.
   *
   * @param path - The mint route.
   * @param body - The request body.
   * @returns The code and its lifetime, or a modelled refusal.
   * @throws The request's error when it is not a modelled refusal.
   */
  private async requestHandoffCode(
    path: string,
    body: Record<string, string>
  ): Promise<
    | { ok: true; code: string; expiresIn: number }
    | Exclude<DesktopHandoffMintOutcome, { ok: true }>
  > {
    try {
      const response = await this.client.post(path, body, {
        retries: 0,
        headers: this.authorizationHeader(),
      });
      const code = readField(response.data, 'code');
      const expiresIn = readField(response.data, 'expires_in');
      if (typeof code !== 'string' || code === '') {
        throw new Error('The handoff response carried no code.');
      }
      return {
        ok: true,
        code,
        expiresIn: typeof expiresIn === 'number' ? expiresIn : 0,
      };
    } catch (error) {
      return this.settleRefusal(
        error,
        classifyDesktopHandoffError(error, HANDOFF_MINT_REASONS)
      );
    }
  }

  /**
   * {@link mintDesktopHandoff} for the handoff page itself: reads the challenge
   * and scheme off the launch URL, defaulting to `location.href`, and mints.
   *
   * @returns The mint outcome.
   */
  async handOffToDesktop(
    input: { url?: string } = {}
  ): Promise<DesktopHandoffMintOutcome> {
    const href = input.url ?? currentLocation()?.href ?? '';
    const request = readDesktopHandoffRequest(href, this.handoffSchemes);
    if (request === null) {
      return desktopHandoffRefusal(
        'invalid-request',
        'The sign-in link from the app is malformed or names an app that is not allowed. Start again from the app.'
      );
    }
    return this.mintDesktopHandoff({
      codeChallenge: request.challenge,
      scheme: request.scheme,
    });
  }

  /**
   * Desktop side of a handoff: redeems a code with the verifier the app kept,
   * and adopts the session it returns exactly as a sign-in would. Any failure
   * spends the code, so a refusal means starting again from the browser.
   *
   * @returns The exchange outcome.
   */
  async exchangeDesktopHandoff(input: {
    code: string;
    codeVerifier: string;
    scheme: string;
  }): Promise<DesktopHandoffExchangeOutcome<TUser>> {
    if (!isHandoffSchemeAllowed(input.scheme, this.handoffSchemes)) {
      return desktopHandoffRefusal(
        'scheme-not-allowed',
        'This app is not allowed to receive a sign-in handoff.'
      );
    }
    if (!isDesktopHandoffVerifier(input.codeVerifier)) {
      return desktopHandoffRefusal(
        'invalid',
        'This sign-in handoff is invalid or has expired. Start again from the app.'
      );
    }
    return this.redeemHandoffCode(this.paths.desktopHandoffExchange, {
      code: input.code,
      code_verifier: input.codeVerifier,
      scheme: normaliseHandoffScheme(input.scheme),
    });
  }

  /**
   * Redeems a handoff code and adopts the session it returns exactly as a
   * sign-in would.
   *
   * @param path - The exchange route.
   * @param body - The request body.
   * @returns The session's user, or a modelled refusal.
   * @throws The request's error when it is not a modelled refusal.
   */
  private async redeemHandoffCode(
    path: string,
    body: Record<string, string>
  ): Promise<DesktopHandoffExchangeOutcome<TUser>> {
    this.setState({ status: 'loading', error: null, pendingMfa: null });
    try {
      const response = await this.postSignIn(path, body, {
        skipUnauthorizedHandling: true,
      });
      const data = response.data;
      const token = data.access_token;
      if (typeof token !== 'string' || token === '') {
        throw new Error('The handoff exchange response carried no token.');
      }
      const expiresIn =
        typeof data.expires_in === 'number' ? data.expires_in : undefined;
      this.adoptSignIn(token, expiresIn);
      const user = await this.settleAuthenticated(
        data.user,
        data.boot,
        this.sessionEpoch
      );
      return { ok: true, user, expiresIn };
    } catch (error) {
      return this.settleRefusal(
        error,
        classifyDesktopHandoffError(error, HANDOFF_EXCHANGE_REASONS)
      );
    }
  }

  /**
   * {@link exchangeDesktopHandoff} from the callback URL the operating system
   * delivered, which names the scheme and carries the code.
   *
   * @returns The exchange outcome.
   */
  async completeDesktopHandoff(input: {
    url: string;
    codeVerifier: string;
  }): Promise<DesktopHandoffExchangeOutcome<TUser>> {
    const callback = readDesktopHandoffCallback(input.url, this.handoffSchemes);
    if (callback === null) {
      return desktopHandoffRefusal(
        'invalid',
        'This sign-in handoff is invalid or has expired. Start again from the app.'
      );
    }
    return this.exchangeDesktopHandoff({
      code: callback.code,
      codeVerifier: input.codeVerifier,
      scheme: callback.scheme,
    });
  }

  /**
   * Browser side of a Chrome extension handoff: mints a single-use code for the
   * signed-in session, bound to the extension's challenge and redirect URI, and
   * returns the `<redirectUri>#code=...&state=...` URL to hand it over with.
   * A redirect URI that is not an allowed extension's answers
   * `scheme-not-allowed` without a request, so no code is ever minted for it.
   *
   * @param input - The extension's challenge, redirect URI and optional nonce.
   * @returns The minted code and callback URL, or a refusal.
   * @throws A server error the handoff does not model.
   */
  async mintExtensionHandoff(input: {
    codeChallenge: string;
    redirectUri: string;
    state?: string;
  }): Promise<ExtensionHandoffMintOutcome> {
    const target = readExtensionHandoffTarget(
      input.redirectUri,
      this.extensionIds
    );
    if (target === null) {
      return desktopHandoffRefusal(
        'scheme-not-allowed',
        'That extension is not recognised. For your safety, nothing was handed over.'
      );
    }
    const state = input.state ?? '';
    if (
      !isDesktopHandoffChallenge(input.codeChallenge) ||
      !isExtensionHandoffState(state)
    ) {
      return desktopHandoffRefusal(
        'invalid-request',
        'The sign-in link from the extension is malformed. Start again from the extension.'
      );
    }
    if (this.accessToken === null) {
      return desktopHandoffRefusal('not-authenticated', 'Sign in first.');
    }
    const minted = await this.requestHandoffCode(this.paths.extensionHandoff, {
      code_challenge: input.codeChallenge,
      code_challenge_method: DESKTOP_HANDOFF_CHALLENGE_METHOD,
      redirect_uri: target.redirectUri,
    });
    if (!minted.ok) {
      return minted;
    }
    return {
      ...minted,
      target,
      callbackUrl: handoffCallbackUrl({
        target,
        code: minted.code,
        state,
        allow: { extensionIds: this.extensionIds },
      }),
    };
  }

  /**
   * {@link mintExtensionHandoff} for the handoff page itself: reads the
   * challenge, redirect URI and state off the launch URL, defaulting to
   * `location.href`, and mints.
   *
   * @param input - The launch URL, when not `location.href`.
   * @returns The minted code and callback URL, or a refusal.
   * @throws A server error the handoff does not model.
   */
  async handOffToExtension(
    input: { url?: string } = {}
  ): Promise<ExtensionHandoffMintOutcome> {
    const href = input.url ?? currentLocation()?.href ?? '';
    const request = readExtensionHandoffRequest(href, this.extensionIds);
    if (request === null) {
      return desktopHandoffRefusal(
        'invalid-request',
        'The sign-in link from the extension is malformed or names an extension that is not allowed. Start again from the extension.'
      );
    }
    return this.mintExtensionHandoff({
      codeChallenge: request.challenge,
      redirectUri: request.target.redirectUri,
      state: request.state,
    });
  }

  /**
   * Extension side of a handoff: redeems a code with the verifier the extension
   * kept, and adopts the session it returns exactly as a sign-in would. Any
   * failure spends the code, so a refusal means starting again.
   *
   * @param input - The code, the verifier and the redirect URI it was sent to.
   * @returns The session's user, or a refusal.
   * @throws A server error the handoff does not model.
   */
  async exchangeExtensionHandoff(input: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
  }): Promise<DesktopHandoffExchangeOutcome<TUser>> {
    const target = readExtensionHandoffTarget(
      input.redirectUri,
      this.extensionIds
    );
    if (target === null) {
      return desktopHandoffRefusal(
        'scheme-not-allowed',
        'That extension is not recognised. For your safety, nothing was handed over.'
      );
    }
    if (!isDesktopHandoffVerifier(input.codeVerifier)) {
      return desktopHandoffRefusal(
        'invalid',
        'This sign-in handoff is invalid or has expired. Start again from the extension.'
      );
    }
    return this.redeemHandoffCode(this.paths.extensionHandoffExchange, {
      code: input.code,
      code_verifier: input.codeVerifier,
      redirect_uri: target.redirectUri,
    });
  }

  /**
   * {@link exchangeExtensionHandoff} from the callback URL the handoff page
   * redirected to, after checking the echoed state against the one sent.
   *
   * @param input - The callback URL, the verifier and the nonce the extension sent.
   * @returns The session's user, or a refusal.
   * @throws A server error the handoff does not model.
   */
  async completeExtensionHandoff(input: {
    url: string;
    codeVerifier: string;
    state?: string;
  }): Promise<DesktopHandoffExchangeOutcome<TUser>> {
    const callback = readExtensionHandoffCallback(input.url, this.extensionIds);
    if (callback === null || callback.state !== (input.state ?? '')) {
      return desktopHandoffRefusal(
        'invalid',
        'This sign-in handoff is invalid or has expired. Start again from the extension.'
      );
    }
    return this.exchangeExtensionHandoff({
      code: callback.code,
      codeVerifier: input.codeVerifier,
      redirectUri: callback.target.redirectUri,
    });
  }

  /**
   * The authorization header for the held access token.
   *
   * @returns The header, or an empty object without a token.
   */
  private authorizationHeader(): Record<string, string> {
    return this.accessToken === null
      ? {}
      : { authorization: `Bearer ${this.accessToken}` };
  }

  /**
   * The WebAuthn adapter, defaulting to `navigator.credentials`. It receives the
   * whole options wrapper rather than the bare `publicKey` document, because a
   * conditional sign-in also needs `mediation` and `signal`, which is what makes
   * `navigator.credentials` itself a valid adapter.
   *
   * @returns The WebAuthn adapter.
   * @throws Error when the runtime has no WebAuthn and none was configured.
   */
  private requireWebAuthn(): WebAuthnAdapter {
    if (this.options.webAuthn !== undefined) {
      return this.options.webAuthn;
    }
    const credentials: WebAuthnAdapter | undefined =
      currentNavigator()?.credentials;
    if (credentials === undefined) {
      throw new Error(
        'WebAuthn is not available in this environment. Pass a webAuthn adapter to createAuthClient.'
      );
    }
    return {
      create: (options: unknown) => credentials.create(options),
      get: (options: unknown) => credentials.get(options),
    };
  }

  /**
   * Posts a sign-in, stopping an owed sign-out in any tab while it runs, so that
   * neither clears the cookie the other relies on. The sign-in waits for nothing.
   *
   * @param path - The sign-in route.
   * @param body - The request body.
   * @param init - Whether to skip the client's 401 handling.
   * @returns The response.
   */
  private postSignIn(
    path: string,
    body: unknown,
    init: { skipUnauthorizedHandling?: boolean } = {}
  ): Promise<ApiResponse<TokenResponseBody>> {
    this.owedRequest?.abort();
    const posted = this.client.post(path, body, {
      parse: parseTokenResponse,
      retries: 0,
      ...init,
    });
    holdLockForSignIn(this.client.baseUrl, posted);
    return posted;
  }

  /**
   * Posts to a route that answers with a token, an MFA challenge, or an error.
   * Shared by every login shaped call, so the MFA branch, the token adoption and
   * the error handling are written once. None of these routes retries.
   *
   * @param path - The login shaped route.
   * @param body - The request body.
   * @param init - Whether to skip the client's 401 handling.
   * @returns The login outcome.
   */
  private async runTokenCall(
    path: string,
    body: unknown,
    init: { skipUnauthorizedHandling?: boolean } = {}
  ): Promise<LoginOutcome<TUser>> {
    this.setState({ status: 'loading', error: null, pendingMfa: null });
    try {
      const response = await this.postSignIn(path, body, init);
      const data = response.data;

      if (data.mfa_required === true) {
        const ticket =
          typeof data.mfa_ticket === 'string' ? data.mfa_ticket : '';
        const factors = asStringArray(data.factors);
        const challenge: MfaChallenge = { ticket, factors };
        this.cancelRetryHold();
        this.setState({
          status: 'anonymous',
          user: null,
          hasAccessToken: false,
          error: null,
          pendingMfa: challenge,
        });
        return { mfaRequired: true, ticket, factors };
      }

      const token = data.access_token;
      if (typeof token !== 'string' || token === '') {
        throw new AuthSessionEndedError({
          message:
            'The login response carried neither a token nor a challenge.',
          reason: 'refresh-failed',
        });
      }
      const expiresIn =
        typeof data.expires_in === 'number' ? data.expires_in : undefined;
      this.adoptSignIn(token, expiresIn);
      const user = await this.settleAuthenticated(
        data.user,
        data.boot,
        this.sessionEpoch
      );
      return { mfaRequired: false, user, expiresIn };
    } catch (error) {
      const asError = error instanceof Error ? error : new Error(String(error));
      this.setState({
        status: this.restingStatus(),
        hasAccessToken: this.accessToken !== null,
        error: asError,
      });
      throw asError;
    }
  }

  /**
   * Writes a user into the store without a round trip, for a caller that already
   * has a fresher copy: the response to a profile edit, or a user the
   * application fetched itself. It touches neither token nor cookie, and leaves
   * `status` alone rather than promoting an anonymous client to authenticated,
   * since a user object is not a session.
   *
   * @param user - The fresher user.
   */
  setUser(user: TUser): void {
    this.setState({ user });
  }

  /**
   * Rotates the access token and then re-reads the user, for a server side change
   * that a token claim carries, such as a confirmed address. The order matters:
   * a page that mounts on the fresh profile must already hold a token the API
   * accepts, which {@link reloadUser} alone would leave stale.
   *
   * Resolves to null without a request when this client holds no session, so a
   * link opened on another device neither ends nor announces anything. A failed
   * rotation resolves to null as {@link refresh} does.
   *
   * @returns The reloaded user, or null when the session has ended.
   */
  async refreshSession(): Promise<TUser | null> {
    if (this.accessToken === null) {
      return null;
    }
    const token = await this.refresh();
    if (token === null) {
      return null;
    }
    return this.reloadUser();
  }

  /**
   * Re-reads the user through the `loadUser` hook, for a caller that changed
   * something the profile reflects. It rotates nothing: the access token and the
   * refresh cookie are untouched, so this is the call to reach for instead of
   * `refresh`, which would spend a rotation to learn a name. Resolves to the
   * current user unchanged when no `loadUser` was configured.
   *
   * A 401 means the token this client holds is no longer good, so the session is
   * ended exactly as a failed refresh ends it, `onSessionEnded` included. Any
   * other failure leaves the session alone and lands in `error`, because a
   * profile route being down is not a reason to sign someone out. An answer that
   * arrives after the session moved on is dropped.
   *
   * @returns The reloaded user, or null.
   */
  async reloadUser(): Promise<TUser | null> {
    const loadUser = this.options.loadUser;
    if (loadUser === undefined) {
      return this.state.user;
    }
    const epoch = this.sessionEpoch;
    try {
      const user = await loadUser(this.client);
      if (this.hasMovedOn(epoch)) {
        return this.state.user;
      }
      this.setState({ user, error: null });
      return user;
    } catch (error) {
      if (this.hasMovedOn(epoch)) {
        return this.state.user;
      }
      if (error instanceof ApiError && error.isUnauthorized) {
        const ended = new AuthSessionEndedError({
          message: error.message,
          code: getAuthErrorCode(error),
          reason: 'refresh-failed',
          cause: error,
        });
        this.endSession(ended, { notify: true, recordError: false });
        return null;
      }
      this.setState({
        error: error instanceof Error ? error : new Error(String(error)),
      });
      return this.state.user;
    }
  }

  /**
   * Moves to the authenticated state, loading the user when a hook was given. A
   * `loadUser` that throws does not undo the session: the token is valid, and a
   * null user is a better outcome than signing someone out.
   *
   * Boot data, when the response embedded any and a receiver was given, is
   * delivered first, so the product's cache is seeded before the status flips.
   * A session that ended, or was replaced, while the user loaded stays as it is.
   *
   * @param embeddedUser - The user the response embedded, if any, unparsed.
   * @param embeddedBoot - The boot data the response embedded, if any,
   *   unparsed.
   * @param epoch - The session epoch the response belongs to.
   * @returns The user, or null.
   */
  private async settleAuthenticated(
    embeddedUser: unknown,
    embeddedBoot: unknown,
    epoch: number
  ): Promise<TUser | null> {
    if (this.hasMovedOn(epoch)) {
      return this.state.user;
    }
    this.options.bootData?.receive(embeddedBoot);
    let user: TUser | null = null;
    let loadError: Error | null = null;
    const parseUser = this.options.parseUser;
    if (
      parseUser !== undefined &&
      embeddedUser !== undefined &&
      embeddedUser !== null
    ) {
      try {
        user = parseResponse(parseUser, embeddedUser);
      } catch (error) {
        loadError = error instanceof Error ? error : new Error(String(error));
      }
    }
    if (user === null && this.options.loadUser !== undefined) {
      try {
        user = await this.options.loadUser(this.client);
        loadError = null;
      } catch (error) {
        loadError = error instanceof Error ? error : new Error(String(error));
      }
    }
    if (this.hasMovedOn(epoch)) {
      return this.state.user;
    }
    this.setState({
      status: 'authenticated',
      user,
      hasAccessToken: this.accessToken !== null,
      error: loadError,
      sessionEnded: null,
      pendingMfa: null,
    });
    return user;
  }
}

/**
 * Options for a client typed to a user, which must say how the user is
 * narrowed: a `parseUser` for the user a token response embeds, a `loadUser`
 * that reads it, or both.
 */
export type TypedAuthClientOptions<TUser> = AuthClientOptions<TUser> &
  (
    | { parseUser: ResponseParser<TUser> }
    | { loadUser: (client: ApiClient) => Promise<TUser | null> }
  );

/**
 * Passes a value through untouched, the user parser of an untyped client.
 *
 * @param value - The embedded user.
 * @returns The same value.
 */
function passThroughUser(value: unknown): unknown {
  return value;
}

/**
 * Constructs an {@link AuthClient} typed to the user `parseUser` or `loadUser`
 * produces.
 *
 * @param options - The client configuration.
 * @returns The new client.
 */
export function createAuthClient<TUser>(
  options: TypedAuthClientOptions<TUser>
): AuthClient<TUser>;
/**
 * Constructs an untyped {@link AuthClient}, whose user is whatever the server
 * sent. With neither `parseUser` nor `loadUser` the embedded user is taken as
 * it is, as before.
 *
 * @param options - The client configuration.
 * @returns The new client.
 */
export function createAuthClient(
  options: AuthClientOptions<unknown>
): AuthClient<unknown>;
/**
 * Constructs an {@link AuthClient}.
 *
 * @param options - The client configuration.
 * @returns The new client.
 */
export function createAuthClient(
  options: AuthClientOptions<unknown>
): AuthClient<unknown> {
  if (options.parseUser === undefined && options.loadUser === undefined) {
    return new AuthClient({ ...options, parseUser: passThroughUser });
  }
  return new AuthClient(options);
}
