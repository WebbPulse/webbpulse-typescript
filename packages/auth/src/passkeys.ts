/**
 * The client half of the identity service's WebAuthn passkey surface. Each
 * ceremony is two round trips with a browser API in between, so
 * {@link AuthClient} runs both legs itself: the challenge is a single use row
 * and holding options across a user interaction strands it.
 */

import { ApiError, getWebbPulseError } from '@webbpulse/api-client';

import { type AuthErrorCode, getAuthErrorCode } from './errors.js';
import { callMethod, isRecord, readField } from './guards.js';

/**
 * One passkey as `GET /passkeys` renders it. The public key is deliberately not
 * in the document: a frontend has no use for it.
 */
export interface Passkey {
  /** base64url, and the identifier the rename and delete routes take. */
  credentialId: string;
  /** The user's label. The server defaults it to `Passkey` when none was given. */
  name: string;
  /** ISO 8601 instant the credential was enrolled. */
  createdAt: string;
  /** ISO 8601 instant of the most recent sign-in through it, when there is one. */
  lastUsedAt: string | undefined;
  /**
   * The transports the authenticator reported. Empty when the browser reported
   * none, which is not an error.
   */
  transports: string[];
  /** The authenticator model's identifier, or `''` when it reported none. */
  aaguid: string;
  /** Whether the credential may be backed up to a provider's cloud. */
  backupEligible: boolean;
  /** Whether it currently is backed up. */
  backupState: boolean;
  /**
   * Whether the authenticator verified the user at enrolment. Such a credential
   * signs in without a second factor later. See {@link PasskeySignedIn}.
   */
  userVerified: boolean;
}

/** The fields every passkey refusal carries. */
interface PasskeyRefusalFields {
  ok: false;
  code: AuthErrorCode | undefined;
  /** The server's own sentence. Render this rather than a local one. */
  message: string;
}

/**
 * A ceremony the server would not accept. One case rather than five, so neither
 * login route becomes an oracle for which credentials or accounts exist.
 */
export interface PasskeyRejected extends PasskeyRefusalFields {
  reason: 'rejected';
}

/** An authenticator that already holds a credential for some account. */
export interface PasskeyAlreadyRegistered extends PasskeyRefusalFields {
  reason: 'already-registered';
}

/**
 * A delete that would leave the account with no way in. Applies only to the last
 * passkey on an account with no password, and the remedy is to set a password
 * first.
 */
export interface PasskeyLastCredential extends PasskeyRefusalFields {
  reason: 'last-credential';
}

/** A passkey that is not on this account. Usually a stale settings page. */
export interface PasskeyNotFound extends PasskeyRefusalFields {
  reason: 'not-found';
}

/** A rename with an empty name. */
export interface PasskeyNameRequired extends PasskeyRefusalFields {
  reason: 'name-required';
}

/**
 * Passkeys this deployment cannot use: the capability is off altogether,
 * passwordless sign-in alone is, or passkeys cannot answer a login MFA
 * challenge, with `code` telling them apart. A page
 * should hide the affected control rather than render a failure.
 */
export interface PasskeysUnavailable extends PasskeyRefusalFields {
  reason: 'unavailable';
}

/** A rate limit. */
export interface PasskeyRateLimited extends PasskeyRefusalFields {
  reason: 'rate-limited';
  /** Seconds to wait, when the server said. Read from `Retry-After` first. */
  retryAfter: number | undefined;
}

/**
 * The user dismissed the browser's prompt, or the browser refused to run the
 * ceremony. Not a server refusal, so `code` is always `undefined` and the
 * message is local.
 */
export interface PasskeyCancelled {
  ok: false;
  reason: 'cancelled';
  code: undefined;
  message: string;
}

/**
 * A ceremony this browser will not run, whatever it reported beforehand. The
 * support probes are advisory: a browser can accept
 * {@link conditionalMediationAvailable} and then refuse the request with a
 * `NotSupportedError`, which headless Chromium does for a discoverable
 * credential. Not a server refusal, so `code` is always `undefined` and the
 * message is local. Hide the control rather than render a failure.
 */
export interface PasskeysNotSupported {
  ok: false;
  reason: 'unsupported';
  code: undefined;
  message: string;
}

/**
 * A step-up or a login MFA challenge on an account with no passkey enrolled.
 * The remedy is to enrol one, or to answer with a code instead, so a product
 * should offer that path rather than treat it as a failure.
 */
export interface PasskeyNoneRegistered extends PasskeyRefusalFields {
  reason: 'no-passkeys';
}

/**
 * An MFA ticket the server would not spend: expired, already used, or never
 * issued. The remedy is to sign in again from the first leg.
 */
export interface PasskeyMfaTicketInvalid extends PasskeyRefusalFields {
  reason: 'ticket-invalid';
}

/** Every refusal the routes and the browser can produce. */
export type PasskeyRefusal =
  | PasskeyRejected
  | PasskeyAlreadyRegistered
  | PasskeyLastCredential
  | PasskeyNotFound
  | PasskeyNameRequired
  | PasskeysUnavailable
  | PasskeyRateLimited
  | PasskeyCancelled
  | PasskeysNotSupported
  | PasskeyNoneRegistered
  | PasskeyMfaTicketInvalid;

/** A passkey that was enrolled. */
export interface PasskeyRegistered {
  ok: true;
  /** The new credential, exactly as the list route would render it. */
  passkey: Passkey;
}

/** What {@link AuthClient.registerPasskey} resolves to. */
export type PasskeyRegistrationOutcome =
  | PasskeyRegistered
  | PasskeyRejected
  | PasskeyAlreadyRegistered
  | PasskeysUnavailable
  | PasskeyRateLimited
  | PasskeyCancelled
  | PasskeysNotSupported;

/**
 * A sign-in that completed. The refresh cookie is set and the access token is
 * held in memory, exactly as after a password login.
 */
export interface PasskeySignedIn {
  ok: true;
  kind: 'signed-in';
  /** The user, when a `loadUser` hook was given or the server embedded one. */
  user: unknown;
  /** Seconds until the access token expires, when the server said. */
  expiresIn: number | undefined;
}

/**
 * A sign-in that still needs a second factor, reached when the authenticator
 * reported no user verification and the account has TOTP enrolled. Finish with
 * `completeTotp({ ticket, code })`, as on the password path.
 */
export interface PasskeyMfaRequired {
  ok: true;
  kind: 'mfa-required';
  /** The single-use ticket to hand to `completeTotp`. */
  ticket: string;
  /** The factors the account can finish with, as the server listed them. */
  factors: string[];
}

/** What {@link AuthClient.signInWithPasskey} resolves to. */
export type PasskeySignInOutcome =
  | PasskeySignedIn
  | PasskeyMfaRequired
  | PasskeyRejected
  | PasskeysUnavailable
  | PasskeyRateLimited
  | PasskeyCancelled
  | PasskeysNotSupported;

/**
 * What {@link AuthClient.completeMfaWithPasskey} resolves to. A success is
 * always `signed-in`, since a passkey answering the challenge is the second
 * factor itself.
 */
export type PasskeyMfaOutcome =
  | PasskeySignedIn
  | PasskeyRejected
  | PasskeyMfaTicketInvalid
  | PasskeysUnavailable
  | PasskeyNoneRegistered
  | PasskeyRateLimited
  | PasskeyCancelled
  | PasskeysNotSupported;

/** The passkeys on the account. */
export interface PasskeysLoaded {
  ok: true;
  passkeys: Passkey[];
}

/** What {@link AuthClient.listPasskeys} resolves to. */
export type PasskeyListOutcome = PasskeysLoaded | PasskeysUnavailable;

/** A passkey that was relabelled. */
export interface PasskeyRenamed {
  ok: true;
  /** The credential with its new name. */
  passkey: Passkey;
}

/** What {@link AuthClient.renamePasskey} resolves to. */
export type PasskeyRenameOutcome =
  PasskeyRenamed | PasskeyNotFound | PasskeyNameRequired | PasskeysUnavailable;

/** A passkey that was removed. */
export interface PasskeyDeleted {
  ok: true;
}

/** What {@link AuthClient.deletePasskey} resolves to. */
export type PasskeyDeleteOutcome =
  | PasskeyDeleted
  | PasskeyNotFound
  | PasskeyLastCredential
  | PasskeysUnavailable;

/**
 * A step-up that produced a fresher access token from a passkey assertion. The
 * same body as a code step-up, so the two paths are interchangeable to a
 * caller: the token is adopted into the client's in-memory store rather than
 * returned.
 */
export interface PasskeyStepUpSucceeded {
  ok: true;
  /** Seconds until the new access token expires, when the server said. */
  expiresIn: number | undefined;
}

/** What {@link AuthClient.stepUpWithPasskey} resolves to. */
export type PasskeyStepUpOutcome =
  | PasskeyStepUpSucceeded
  | PasskeyRejected
  | PasskeysUnavailable
  | PasskeyRateLimited
  | PasskeyCancelled
  | PasskeysNotSupported
  | PasskeyNoneRegistered;

/** Where the passkey routes live, relative to the base URL. */
export interface PasskeyPaths {
  /** Defaults to `/api/auth/passkeys/register/options`. */
  passkeyRegisterOptions?: string;
  /** Defaults to `/api/auth/passkeys/register/verify`. */
  passkeyRegisterVerify?: string;
  /** Defaults to `/api/auth/login/passkey/options`. */
  passkeyLoginOptions?: string;
  /** Defaults to `/api/auth/login/passkey/verify`. */
  passkeyLoginVerify?: string;
  /**
   * Defaults to `/api/auth/step-up/passkey/options`. The options leg of a
   * passkey step-up, which is scoped to the signed-in caller and so needs a
   * bearer token; the verify leg is the ordinary `stepUp` path.
   */
  stepUpPasskeyOptions?: string;
  /**
   * Defaults to `/api/auth/login/mfa/passkey/options`. The options leg of a
   * login MFA challenge answered with a passkey, which takes the MFA ticket and
   * does not spend it.
   */
  loginMfaPasskeyOptions?: string;
  /**
   * Defaults to `/api/auth/login/mfa/passkey/verify`. Spends the MFA ticket
   * against the assertion and issues the session.
   */
  loginMfaPasskeyVerify?: string;
  /**
   * Defaults to `/api/auth/passkeys`: the collection for the list, and the base
   * the rename and the delete append a credential id to.
   */
  passkeys?: string;
}

/**
 * What the options routes answer. `publicKey` is WebAuthn JSON passed to the
 * browser untouched; `challengeId` never reaches the browser and goes back on
 * the verify leg.
 */
export interface PasskeyChallenge {
  challengeId: string;
  publicKey: Record<string, unknown>;
}

/**
 * The WebAuthn surface the client uses. Typed structurally rather than against
 * the DOM, so the package type checks in Node and a test can supply a stub,
 * while `navigator.credentials` itself still satisfies it.
 */
export interface WebAuthnAdapter {
  /** Wraps `navigator.credentials.create`. */
  create(options: unknown): Promise<unknown>;
  /** Wraps `navigator.credentials.get`. */
  get(options: unknown): Promise<unknown>;
}

/**
 * Whether this browser can do WebAuthn at all. Call it before rendering a
 * passkey button. False in Node and over plain HTTP, since WebAuthn is a
 * secure-context API.
 *
 * @returns True when WebAuthn is available.
 */
export function passkeysSupported(): boolean {
  return (
    typeof globalThis === 'object' &&
    readField(globalThis, 'PublicKeyCredential') !== undefined
  );
}

/**
 * Whether this browser can offer passkeys in an autofill dropdown. A separate
 * capability from {@link passkeysSupported}, and async because the answer comes
 * from a promise. Resolves false rather than rejecting when the API is absent.
 *
 * @example
 * ```ts
 * if (await conditionalMediationAvailable()) {
 *   void auth.signInWithPasskey({ mediation: 'conditional' });
 * }
 * ```
 * @returns True when conditional mediation is available.
 */
export async function conditionalMediationAvailable(): Promise<boolean> {
  const ctor: Partial<typeof PublicKeyCredential> | undefined =
    globalThis.PublicKeyCredential;
  if (typeof ctor?.isConditionalMediationAvailable !== 'function') {
    return false;
  }
  try {
    return (await ctor.isConditionalMediationAvailable()) === true;
  } catch {
    return false;
  }
}

/**
 * True when a thrown value is the user dismissing the browser's prompt.
 * `NotAllowedError` covers a cancelled or timed out ceremony, which the
 * specification refuses to distinguish, and `AbortError` a torn down
 * conditional sign-in. Recognised by `name`, since `DOMException` is not
 * defined in every runtime this package type checks in.
 *
 * @param error - The thrown value.
 * @returns True for a dismissed prompt.
 */
export function isPasskeyCancellation(error: unknown): boolean {
  const name = readField(error, 'name');
  return name === 'NotAllowedError' || name === 'AbortError';
}

/**
 * True when a thrown value is the browser refusing to run the ceremony at all,
 * rather than a user dismissing it. `NotSupportedError` is what a browser
 * raises for a request it cannot satisfy, such as headless Chromium on a
 * discoverable credential with an empty `allowCredentials`, and it arrives
 * after the support probes have already said yes. Recognised by `name`, since
 * `DOMException` is not defined in every runtime this package type checks in.
 *
 * @param error - The thrown value.
 * @returns True when the browser refused the ceremony.
 */
export function isPasskeyUnsupported(error: unknown): boolean {
  return readField(error, 'name') === 'NotSupportedError';
}

/**
 * base64url to `ArrayBuffer`, for the fallback conversions.
 *
 * @param value - The base64url string.
 * @returns The decoded bytes.
 */
export function base64UrlToBuffer(value: string): ArrayBuffer {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, '='));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes.buffer;
}

/**
 * `ArrayBuffer` to base64url, for the fallback conversions.
 *
 * @param value - The bytes to encode.
 * @returns The base64url string.
 */
export function bufferToBase64Url(value: ArrayBuffer | Uint8Array): string {
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/**
 * `PublicKeyCredentialCreationOptionsJSON` to the browser's option object, the
 * fallback for a browser with no `parseCreationOptionsFromJSON`. Converts only
 * the three `BufferSource` fields and copies everything else through untouched.
 *
 * @param json - The creation options JSON.
 * @returns The options with buffers decoded.
 */
export function toCreationOptions(
  json: Record<string, unknown>
): Record<string, unknown> {
  const options: Record<string, unknown> = { ...json };
  if (typeof json['challenge'] === 'string') {
    options['challenge'] = base64UrlToBuffer(json['challenge']);
  }
  const fields = json['user'];
  if (isRecord(fields)) {
    options['user'] =
      typeof fields['id'] === 'string'
        ? { ...fields, id: base64UrlToBuffer(fields['id']) }
        : { ...fields };
  }
  const exclude = json['excludeCredentials'];
  if (Array.isArray(exclude)) {
    options['excludeCredentials'] = exclude.map(descriptorToBuffers);
  }
  return options;
}

/**
 * `PublicKeyCredentialRequestOptionsJSON` to the browser's option object.
 * Converts the challenge and each `allowCredentials` id; a discoverable request
 * has neither and is left as it arrived.
 *
 * @param json - The request options JSON.
 * @returns The options with buffers decoded.
 */
export function toRequestOptions(
  json: Record<string, unknown>
): Record<string, unknown> {
  const options: Record<string, unknown> = { ...json };
  if (typeof json['challenge'] === 'string') {
    options['challenge'] = base64UrlToBuffer(json['challenge']);
  }
  const allow = json['allowCredentials'];
  if (Array.isArray(allow)) {
    options['allowCredentials'] = allow.map(descriptorToBuffers);
  }
  return options;
}

/**
 * One `PublicKeyCredentialDescriptor`, with its base64url `id` decoded.
 *
 * @param fields - The descriptor.
 * @returns The descriptor with its id decoded.
 */
function descriptorToBuffers(fields: unknown): unknown {
  if (!isRecord(fields)) {
    return fields;
  }
  return typeof fields['id'] === 'string'
    ? { ...fields, id: base64UrlToBuffer(fields['id']) }
    : { ...fields };
}

/**
 * A `PublicKeyCredential` to the JSON the server expects, for a browser whose
 * credentials have no `toJSON`. The ceremonies are told apart by their fields:
 * an attestation has `attestationObject` and an assertion has `signature`.
 * A value that is already a plain object is returned unchanged.
 *
 * @param source - The credential.
 * @returns The credential's JSON form.
 */
export function credentialToJSON(source: unknown): Record<string, unknown> {
  if (!isRecord(source)) {
    return {};
  }

  const json = callMethod(source, 'toJSON');
  if (isRecord(json)) {
    return json;
  }

  const rawId = source['rawId'];
  if (rawId === undefined) {
    return source;
  }

  const response = source['response'];
  const fields = isRecord(response) ? response : {};
  const out: Record<string, unknown> = {
    id: typeof source['id'] === 'string' ? source['id'] : encodeBuffer(rawId),
    rawId: encodeBuffer(rawId),
    type: typeof source['type'] === 'string' ? source['type'] : 'public-key',
    clientExtensionResults:
      typeof source['getClientExtensionResults'] === 'function'
        ? callMethod(source, 'getClientExtensionResults')
        : {},
  };
  if (source['authenticatorAttachment'] != null) {
    out['authenticatorAttachment'] = source['authenticatorAttachment'];
  }

  const inner: Record<string, unknown> = {
    clientDataJSON: encodeBuffer(fields['clientDataJSON']),
  };
  if (fields['attestationObject'] !== undefined) {
    inner['attestationObject'] = encodeBuffer(fields['attestationObject']);
    if (typeof fields['getTransports'] === 'function') {
      inner['transports'] = callMethod(fields, 'getTransports');
    }
  } else {
    inner['authenticatorData'] = encodeBuffer(fields['authenticatorData']);
    inner['signature'] = encodeBuffer(fields['signature']);
    inner['userHandle'] =
      fields['userHandle'] == null ? null : encodeBuffer(fields['userHandle']);
  }
  out['response'] = inner;
  return out;
}

/**
 * base64url for a buffer, passing a string through unchanged.
 *
 * @param value - A buffer or a string.
 * @returns The base64url string.
 */
function encodeBuffer(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (value instanceof Uint8Array || value instanceof ArrayBuffer) {
    return bufferToBase64Url(value);
  }
  return '';
}

/**
 * Reads a challenge off an options route's body. Both routes answer the same
 * shape, and each field is defended rather than trusted, because this crosses a
 * repository boundary with nothing enforcing it at build time.
 *
 * @param body - The options route's body.
 * @returns The challenge.
 */
export function parsePasskeyChallenge(body: unknown): PasskeyChallenge {
  if (!isRecord(body)) {
    return { challengeId: '', publicKey: {} };
  }
  const record = body;
  const publicKey = record['publicKey'];
  return {
    challengeId:
      typeof record['challenge_id'] === 'string' ? record['challenge_id'] : '',
    publicKey: isRecord(publicKey) ? publicKey : {},
  };
}

/**
 * One passkey off a management route's body, defended field by field.
 *
 * @param record - One entry of the passkey list.
 * @returns The passkey, or null.
 */
export function parsePasskey(record: unknown): Passkey | null {
  if (!isRecord(record)) {
    return null;
  }
  const credentialId = record['credential_id'];
  if (typeof credentialId !== 'string' || credentialId === '') {
    return null;
  }
  const lastUsedAt = record['last_used_at'];
  const transports = record['transports'];
  return {
    credentialId,
    name: typeof record['name'] === 'string' ? record['name'] : '',
    createdAt:
      typeof record['created_at'] === 'string' ? record['created_at'] : '',
    lastUsedAt:
      typeof lastUsedAt === 'string' && lastUsedAt !== ''
        ? lastUsedAt
        : undefined,
    transports: Array.isArray(transports)
      ? transports.filter((value): value is string => typeof value === 'string')
      : [],
    aaguid: typeof record['aaguid'] === 'string' ? record['aaguid'] : '',
    backupEligible: record['backup_eligible'] === true,
    backupState: record['backup_state'] === true,
    userVerified: record['user_verified'] === true,
  };
}

/**
 * Reads the `passkeys` array off the list route's body.
 *
 * @param body - The list route's body.
 * @returns The parsed passkeys.
 */
export function parsePasskeys(body: unknown): Passkey[] {
  if (typeof body !== 'object' || body === null) {
    return [];
  }
  const raw = readField(body, 'passkeys');
  if (!Array.isArray(raw)) {
    return [];
  }
  const passkeys: Passkey[] = [];
  for (const entry of raw) {
    const parsed = parsePasskey(entry);
    if (parsed !== null) {
      passkeys.push(parsed);
    }
  }
  return passkeys;
}

/**
 * Reads a retry hint in seconds off a 429: the `Retry-After` header first, then
 * a `retry_after` in the envelope's `details`.
 *
 * @param error - The 429 error.
 * @returns The retry hint in seconds, or undefined.
 */
function retryAfterOf(error: ApiError): number | undefined {
  if (error.retryAfterSeconds !== undefined) {
    return error.retryAfterSeconds;
  }
  const { details } = getWebbPulseError(error);
  if (details === undefined || Array.isArray(details)) {
    return undefined;
  }
  const value = details['retry_after'];
  const seconds = typeof value === 'string' ? Number(value) : value;
  return typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= 0
    ? seconds
    : undefined;
}

/** The sentence a browser-side refusal to run the ceremony renders. */
const UNSUPPORTED_MESSAGE = 'Passkeys are not available in this browser.';

/**
 * Classifies a thrown error from one of the passkey routes, or returns null.
 * `expected` is the set of reasons the calling method models, so a refusal that
 * is an outcome on one route cannot become a silent success on another. A
 * cancelled browser prompt classifies here too, since both ceremony methods
 * treat it exactly as they treat a server refusal, as does a browser that
 * refuses the ceremony outright once `unsupported` is in `expected`.
 *
 * @param error - The thrown value.
 * @param expected - The reasons the calling method models.
 * @param options - Whether browser-side refusals are modelled.
 * @returns The refusal, or null.
 */
export function classifyPasskeyError<
  TReason extends PasskeyRefusal['reason'],
  TRefusal extends PasskeyRefusal = Extract<
    PasskeyRefusal,
    { reason: TReason }
  >,
>(
  error: unknown,
  expected: ReadonlySet<TReason>,
  options: PasskeyClassifyOptions = {}
): TRefusal | null {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
  return classify(error, expected, options) as TRefusal | null;
}

/** What {@link classifyPasskeyError} needs to know about the ceremony. */
export interface PasskeyClassifyOptions {
  /**
   * True when the throw came out of a `navigator.credentials.get` armed with
   * `mediation: 'conditional'`. An autofill ceremony is speculative and its
   * every browser-side rejection is a refusal to run rather than a failure,
   * since nothing a user did started it and nothing they see reports it.
   */
  conditionalMediation?: boolean;
}

/**
 * The untyped body of {@link classifyPasskeyError}. Split out because
 * TypeScript cannot prove a concrete reason object satisfies an unresolved
 * `TReason`, so the cast lives here once rather than at each call site.
 *
 * @param error - The thrown value.
 * @param expected - The reasons the calling method models.
 * @param options - Whether browser-side refusals are modelled.
 * @returns The refusal, or null.
 */
function classify(
  error: unknown,
  expected: ReadonlySet<PasskeyRefusal['reason']>,
  options: PasskeyClassifyOptions
): PasskeyRefusal | null {
  if (isPasskeyCancellation(error) && expected.has('cancelled')) {
    return {
      ok: false,
      reason: 'cancelled',
      code: undefined,
      message: 'The passkey prompt was dismissed.',
    };
  }
  if (
    expected.has('unsupported') &&
    !(error instanceof ApiError) &&
    (isPasskeyUnsupported(error) || options.conditionalMediation === true)
  ) {
    return {
      ok: false,
      reason: 'unsupported',
      code: undefined,
      message: UNSUPPORTED_MESSAGE,
    };
  }
  if (!(error instanceof ApiError)) {
    return null;
  }
  const envelope = getWebbPulseError(error);
  const rawCode = envelope.errorCode;
  const base = {
    ok: false as const,
    code: getAuthErrorCode(error),
    message: envelope.message,
  };

  if (
    rawCode === 'PASSKEY_ALREADY_REGISTERED' &&
    expected.has('already-registered')
  ) {
    return { ...base, reason: 'already-registered' };
  }
  if (rawCode === 'LAST_CREDENTIAL' && expected.has('last-credential')) {
    return { ...base, reason: 'last-credential' };
  }
  if (rawCode === 'PASSKEY_NOT_FOUND' && expected.has('not-found')) {
    return { ...base, reason: 'not-found' };
  }
  if (rawCode === 'PASSKEY_NAME_REQUIRED' && expected.has('name-required')) {
    return { ...base, reason: 'name-required' };
  }
  if (
    (rawCode === 'PASSKEYS_DISABLED' ||
      rawCode === 'PASSKEY_LOGIN_DISABLED' ||
      rawCode === 'PASSKEY_FACTOR_DISABLED') &&
    expected.has('unavailable')
  ) {
    return { ...base, reason: 'unavailable' };
  }
  if (rawCode === 'PASSKEY_NONE_REGISTERED' && expected.has('no-passkeys')) {
    return { ...base, reason: 'no-passkeys' };
  }
  if (rawCode === 'MFA_TICKET_INVALID' && expected.has('ticket-invalid')) {
    return { ...base, reason: 'ticket-invalid' };
  }
  if (
    (rawCode === 'PASSKEY_REJECTED' ||
      rawCode === 'PASSKEY_CHALLENGE_INVALID' ||
      rawCode === 'CREDENTIAL_REQUIRED') &&
    expected.has('rejected')
  ) {
    return { ...base, reason: 'rejected' };
  }
  if (error.status === 429 && expected.has('rate-limited')) {
    return { ...base, reason: 'rate-limited', retryAfter: retryAfterOf(error) };
  }
  return null;
}
