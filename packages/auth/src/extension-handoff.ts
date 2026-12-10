/**
 * Browser to Chrome extension session handoff, the extension twin of the desktop
 * handoff. The extension opens the web app's handoff page with a PKCE challenge,
 * a nonce and its redirect URI; the signed-in browser mints a single-use code
 * bound to the challenge and redirect URI and hands it back in the fragment of
 * that URI; the extension redeems the code with its verifier. Both sides accept
 * only `chrome-extension://<id>/...` and `https://<id>.chromiumapp.org/...`
 * redirect URIs whose extension id is on an allowlist the application
 * configures, so the page can never become an open redirect.
 */

import {
  DESKTOP_HANDOFF_CODE_PARAM,
  type DesktopHandoffInvalidRequest,
  type DesktopHandoffNotAuthenticated,
  type DesktopHandoffRateLimited,
  type DesktopHandoffSchemeNotAllowed,
  type DesktopHandoffUnavailable,
  desktopHandoffCallbackUrl,
  isDesktopHandoffChallenge,
  isHandoffSchemeAllowed,
} from './desktop-handoff.js';

/** The default web page an extension opens to start a handoff. */
export const EXTENSION_HANDOFF_PAGE_PATH = '/auth/extension-handoff';

/** The query parameters the extension launch URL carries. */
export const EXTENSION_HANDOFF_PARAMS = {
  challenge: 'code_challenge',
  redirectUri: 'redirect_uri',
  state: 'state',
} as const;

/** The fragment parameter the extension's nonce is echoed back in. */
export const EXTENSION_HANDOFF_STATE_PARAM = 'state';

const EXTENSION_ID_PATTERN = /^[a-p]{32}$/;

const CHROMIUMAPP_HOST_PATTERN = /^([a-p]{32})\.chromiumapp\.org$/;

const CHROME_EXTENSION_PREFIX = 'chrome-extension://';

const CODE_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

const STATE_PATTERN = /^[A-Za-z0-9._~-]{0,512}$/;

/** Where the two extension handoff routes live, relative to the base URL. */
export interface ExtensionHandoffPaths {
  /** Defaults to `/api/auth/extension/handoff`. */
  extensionHandoff?: string;
  /** Defaults to `/api/auth/extension/token`. */
  extensionHandoffExchange?: string;
}

/** A desktop app reached through its custom URL scheme. */
export interface AppSchemeHandoffTarget {
  kind: 'app-scheme';
  /** The custom scheme, such as `myapp`. */
  scheme: string;
}

/** A Chrome extension reached through a redirect URI it owns. */
export interface ChromeExtensionHandoffTarget {
  kind: 'chrome-extension';
  /** The 32 character extension id the redirect URI names. */
  extensionId: string;
  /** The redirect URI, without query or fragment. The code goes in its fragment. */
  redirectUri: string;
}

/** Anything a handoff can deliver a code to. */
export type HandoffTarget =
  AppSchemeHandoffTarget | ChromeExtensionHandoffTarget;

/** The allowlists a handoff target is checked against. Omitted lists allow nothing. */
export interface HandoffAllowlist {
  /** Custom URL schemes, as `desktopHandoffSchemes` takes them. */
  schemes?: readonly string[];
  /** Chrome extension ids. */
  extensionIds?: readonly string[];
}

/**
 * An extension id as an allowlist stores it: trimmed, lower case, without a
 * `chrome-extension://` prefix or a trailing slash.
 *
 * @param value - The id as configured, such as `chrome-extension://abc.../`.
 * @returns The bare id.
 */
export function normaliseExtensionId(value: string): string {
  let id = value.trim().toLowerCase();
  if (id.startsWith(CHROME_EXTENSION_PREFIX)) {
    id = id.slice(CHROME_EXTENSION_PREFIX.length);
  }
  if (id.endsWith('/')) {
    id = id.slice(0, -1);
  }
  return id;
}

/**
 * The extension id allowlist normalised, throwing on an entry that is not a
 * Chrome extension id, so a misconfiguration fails at startup.
 *
 * @param ids - The configured ids.
 * @returns The normalised ids, without duplicates.
 * @throws Error when an entry is not 32 letters from `a` to `p`.
 */
export function normaliseExtensionAllowlist(
  ids: readonly string[]
): readonly string[] {
  const normalised = ids.map(normaliseExtensionId);
  for (const id of normalised) {
    if (!EXTENSION_ID_PATTERN.test(id)) {
      throw new Error(
        `"${id}" cannot be an extension handoff target: use a 32 character Chrome extension id.`
      );
    }
  }
  return [...new Set(normalised)];
}

/**
 * Whether an extension id is on the allowlist. An empty allowlist allows nothing.
 *
 * @param id - The candidate id, in any form {@link normaliseExtensionId} accepts.
 * @param allowedIds - The allowlist.
 * @returns True only for a well formed id the allowlist names.
 */
export function isExtensionIdAllowed(
  id: string,
  allowedIds: readonly string[]
): boolean {
  const candidate = normaliseExtensionId(id);
  if (!EXTENSION_ID_PATTERN.test(candidate)) {
    return false;
  }
  return allowedIds.some((entry) => normaliseExtensionId(entry) === candidate);
}

/**
 * The extension id a parsed redirect URI names, or null when it is neither a
 * `chrome-extension:` URL nor a `chromiumapp.org` host.
 *
 * @param url - The parsed redirect URI.
 * @returns The id, still to be checked against the allowlist.
 */
function extensionIdOf(url: URL): string | null {
  if (url.protocol === 'chrome-extension:') {
    return EXTENSION_ID_PATTERN.test(url.hostname) ? url.hostname : null;
  }
  if (url.protocol === 'https:') {
    return CHROMIUMAPP_HOST_PATTERN.exec(url.hostname)?.[1] ?? null;
  }
  return null;
}

/**
 * Parses an extension redirect URI and checks it, keeping its query and
 * fragment for the caller to judge.
 *
 * @param href - The redirect URI.
 * @param allowedIds - The extension id allowlist.
 * @returns The parsed URL and the target it names, or null when it is not an
 *   allowed extension target.
 */
function parseExtensionUrl(
  href: string,
  allowedIds: readonly string[]
): { url: URL; target: ChromeExtensionHandoffTarget } | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.username !== '' || url.password !== '' || url.port !== '') {
    return null;
  }
  const extensionId = extensionIdOf(url);
  if (extensionId === null || !isExtensionIdAllowed(extensionId, allowedIds)) {
    return null;
  }
  return {
    url,
    target: {
      kind: 'chrome-extension',
      extensionId,
      redirectUri: `${url.protocol}//${url.host}${url.pathname}`,
    },
  };
}

/**
 * Reads a redirect URI as an extension handoff target, or null when it is
 * malformed, on another scheme or host, carries credentials, a port, a query or
 * a fragment, or names an extension off the allowlist.
 *
 * @param redirectUri - The URI the extension asked the code to be sent to.
 * @param allowedIds - The extension id allowlist.
 * @returns The validated target.
 */
export function readExtensionHandoffTarget(
  redirectUri: string,
  allowedIds: readonly string[]
): ChromeExtensionHandoffTarget | null {
  const parsed = parseExtensionUrl(redirectUri, allowedIds);
  if (parsed === null) {
    return null;
  }
  if (redirectUri.includes('?') || redirectUri.includes('#')) {
    return null;
  }
  return parsed.target;
}

/**
 * Whether a target is one the allowlists permit: an allowed custom scheme, or
 * an allowed extension's redirect URI.
 *
 * @param target - The target to check.
 * @param allow - The scheme and extension id allowlists.
 * @returns True only when the target may receive a code.
 */
export function isHandoffTargetAllowed(
  target: HandoffTarget,
  allow: HandoffAllowlist
): boolean {
  if (target.kind === 'app-scheme') {
    return isHandoffSchemeAllowed(target.scheme, allow.schemes ?? []);
  }
  const read = readExtensionHandoffTarget(
    target.redirectUri,
    allow.extensionIds ?? []
  );
  return read !== null && read.extensionId === target.extensionId;
}

/** Input to {@link handoffCallbackUrl}. */
export interface HandoffCallbackInput {
  target: HandoffTarget;
  code: string;
  /** The nonce the target sent, echoed back so it can match its request. */
  state?: string;
  allow: HandoffAllowlist;
}

/**
 * The URL that delivers a code to a target: `<scheme>://auth/handoff?code=...`
 * for an app scheme, and `<redirectUri>#code=...&state=...` for an extension,
 * where the fragment keeps the code out of server logs and `Referer`.
 *
 * @param input - The target, code, optional state and allowlists.
 * @returns The URL to navigate to.
 * @throws Error when the target is off the allowlist or the state is malformed,
 *   so a crafted request can never send a code anywhere else.
 */
export function handoffCallbackUrl(input: HandoffCallbackInput): string {
  const state = input.state ?? '';
  if (!STATE_PATTERN.test(state)) {
    throw new Error('The handoff state is malformed.');
  }
  if (!isHandoffTargetAllowed(input.target, input.allow)) {
    throw new Error('This target is not on the handoff allowlist.');
  }
  if (input.target.kind === 'app-scheme') {
    const url = desktopHandoffCallbackUrl(
      input.target.scheme,
      input.code,
      input.allow.schemes ?? []
    );
    return state === ''
      ? url
      : `${url}&${EXTENSION_HANDOFF_STATE_PARAM}=${encodeURIComponent(state)}`;
  }
  const fragment = new URLSearchParams({
    [DESKTOP_HANDOFF_CODE_PARAM]: input.code,
  });
  if (state !== '') {
    fragment.set(EXTENSION_HANDOFF_STATE_PARAM, state);
  }
  return `${input.target.redirectUri}#${fragment.toString()}`;
}

/** Options for {@link extensionHandoffLaunchUrl}. */
export interface ExtensionHandoffLaunchOptions {
  /** The web app's origin, such as `https://app.example.com`. */
  origin: string;
  challenge: string;
  /** The extension's redirect URI, such as `chrome.identity.getRedirectURL()`. */
  redirectUri: string;
  /** A nonce the extension keeps and checks when the code comes back. */
  state?: string;
  allowedExtensionIds: readonly string[];
  /** The handoff page. Defaults to {@link EXTENSION_HANDOFF_PAGE_PATH}. */
  path?: string;
}

/**
 * The URL an extension opens, in a tab or `chrome.identity.launchWebAuthFlow`,
 * to start a handoff.
 *
 * @param options - Where the page is and what to ask it for.
 * @returns The launch URL.
 * @throws Error on a redirect URI off the allowlist, a malformed challenge or a
 *   malformed state.
 */
export function extensionHandoffLaunchUrl(
  options: ExtensionHandoffLaunchOptions
): string {
  const target = readExtensionHandoffTarget(
    options.redirectUri,
    options.allowedExtensionIds
  );
  if (target === null) {
    throw new Error(
      'This redirect URI is not on the extension handoff allowlist.'
    );
  }
  if (!isDesktopHandoffChallenge(options.challenge)) {
    throw new Error('The challenge is not an S256 PKCE challenge.');
  }
  const state = options.state ?? '';
  if (!STATE_PATTERN.test(state)) {
    throw new Error('The handoff state is malformed.');
  }
  const url = new URL(
    options.path ?? EXTENSION_HANDOFF_PAGE_PATH,
    options.origin
  );
  url.searchParams.set(EXTENSION_HANDOFF_PARAMS.challenge, options.challenge);
  url.searchParams.set(
    EXTENSION_HANDOFF_PARAMS.redirectUri,
    target.redirectUri
  );
  if (state !== '') {
    url.searchParams.set(EXTENSION_HANDOFF_PARAMS.state, state);
  }
  return url.toString();
}

/** What an extension launch URL asks for, once validated. */
export interface ExtensionHandoffRequest {
  challenge: string;
  target: ChromeExtensionHandoffTarget;
  /** The extension's nonce, or an empty string when it sent none. */
  state: string;
}

/**
 * Reads the challenge, redirect URI and state off the launch URL the handoff
 * page was opened with.
 *
 * @param href - The page's URL.
 * @param allowedIds - The extension id allowlist.
 * @returns The request, or null when any part is missing, malformed or off the
 *   allowlist.
 */
export function readExtensionHandoffRequest(
  href: string,
  allowedIds: readonly string[]
): ExtensionHandoffRequest | null {
  let url: URL;
  try {
    url = new URL(href, 'https://handoff.invalid');
  } catch {
    return null;
  }
  const challenge =
    url.searchParams.get(EXTENSION_HANDOFF_PARAMS.challenge) ?? '';
  const redirectUri =
    url.searchParams.get(EXTENSION_HANDOFF_PARAMS.redirectUri) ?? '';
  const state = url.searchParams.get(EXTENSION_HANDOFF_PARAMS.state) ?? '';
  if (!isDesktopHandoffChallenge(challenge) || !STATE_PATTERN.test(state)) {
    return null;
  }
  const target = readExtensionHandoffTarget(redirectUri, allowedIds);
  if (target === null) {
    return null;
  }
  return { challenge, target, state };
}

/** What an extension callback URL carries, once validated. */
export interface ExtensionHandoffCallback {
  target: ChromeExtensionHandoffTarget;
  code: string;
  /** The echoed nonce, or an empty string. Compare it with the one you sent. */
  state: string;
}

/**
 * Reads the code and state out of the fragment of the URL the handoff page
 * redirected to, such as the URL `launchWebAuthFlow` resolves with.
 *
 * @param href - The callback URL.
 * @param allowedIds - The extension id allowlist.
 * @returns The callback, or null when the URL is not an allowed extension
 *   target or carries no usable code.
 */
export function readExtensionHandoffCallback(
  href: string,
  allowedIds: readonly string[]
): ExtensionHandoffCallback | null {
  const parsed = parseExtensionUrl(href, allowedIds);
  if (parsed === null || parsed.url.search !== '') {
    return null;
  }
  const fragment = new URLSearchParams(parsed.url.hash.slice(1));
  const code = fragment.get(DESKTOP_HANDOFF_CODE_PARAM) ?? '';
  const state = fragment.get(EXTENSION_HANDOFF_STATE_PARAM) ?? '';
  if (!CODE_PATTERN.test(code) || !STATE_PATTERN.test(state)) {
    return null;
  }
  return { target: parsed.target, code, state };
}

/** A minted code, and the callback URL to hand it to the extension with. */
export interface ExtensionHandoffMinted {
  ok: true;
  code: string;
  expiresIn: number;
  target: ChromeExtensionHandoffTarget;
  /** Pass this to `location.replace` to hand the code to the extension. */
  callbackUrl: string;
}

/**
 * What {@link AuthClient.mintExtensionHandoff} resolves to. A redirect URI off
 * the allowlist, on either side, answers `scheme-not-allowed`.
 */
export type ExtensionHandoffMintOutcome =
  | ExtensionHandoffMinted
  | DesktopHandoffSchemeNotAllowed
  | DesktopHandoffInvalidRequest
  | DesktopHandoffNotAuthenticated
  | DesktopHandoffUnavailable
  | DesktopHandoffRateLimited;

/**
 * Whether a state value is one the handoff carries: up to 512 URL-safe
 * characters.
 *
 * @param value - The candidate state.
 * @returns True when it can travel in the launch and callback URLs.
 */
export function isExtensionHandoffState(value: string): boolean {
  return STATE_PATTERN.test(value);
}
