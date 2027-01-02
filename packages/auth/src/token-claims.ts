/**
 * Reads claims off a JWT access token without verifying it. The server is the
 * only judge of a token; these reads only let a client decide whether asking
 * would be worthwhile.
 */

import { isRecord } from './guards.js';

/**
 * Decodes a base64url JWT segment to text.
 *
 * @param segment - The encoded segment.
 * @returns The decoded text, or null when it does not decode.
 */
function decodeBase64Url(segment: string): string | null {
  const base64 = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

/**
 * The payload of a JWT as an object, or null when it does not decode.
 *
 * @param token - The JWT.
 * @returns The claims, or null.
 */
export function decodeJwtClaims(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  const payload = parts[1];
  if (parts.length !== 3 || payload === undefined || payload === '') {
    return null;
  }
  const json = decodeBase64Url(payload);
  if (json === null) {
    return null;
  }
  try {
    const claims: unknown = JSON.parse(json);
    return isRecord(claims) && !Array.isArray(claims) ? claims : null;
  } catch {
    return null;
  }
}

/**
 * The `auth_time` claim of a JWT in epoch seconds, or null when the token does
 * not decode or carries no finite numeric `auth_time`.
 *
 * @param token - The JWT, or null.
 * @returns The claim in epoch seconds, or null.
 */
export function readAuthTime(token: string | null): number | null {
  if (token === null || token === '') {
    return null;
  }
  const value = decodeJwtClaims(token)?.['auth_time'];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * The `sub` claim of a JWT, the subject the token was issued to, or null when
 * the token does not decode or carries no non-empty string `sub`.
 *
 * @param token - The JWT, or null.
 * @returns The subject, or null.
 */
export function readSubject(token: string | null): string | null {
  if (token === null || token === '') {
    return null;
  }
  const value = decodeJwtClaims(token)?.['sub'];
  return typeof value === 'string' && value !== '' ? value : null;
}

/**
 * The `sid` claim of a JWT, the id of the session the token belongs to, or null
 * when the token does not decode or carries no non-empty string `sid`. The id
 * has no format a client may rely on.
 *
 * @param token - The JWT, or null.
 * @returns The session id, or null.
 */
export function readSessionId(token: string | null): string | null {
  if (token === null || token === '') {
    return null;
  }
  const value = decodeJwtClaims(token)?.['sid'];
  return typeof value === 'string' && value !== '' ? value : null;
}
