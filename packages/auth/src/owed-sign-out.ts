/**
 * Remembers a sign-out the server has not confirmed, and keeps the requests that
 * finish it apart from a sign-in in any tab of the same origin.
 */

import { currentNavigator, readField } from './guards.js';

/** How long a marker is kept, the longest a session can live. */
const MARKER_LIFETIME_MS = 90 * 24 * 60 * 60 * 1000;

/** A sign-out the server has not confirmed. */
export interface OwedSignOut {
  /** The id of the session that was signed out, as the server wrote it. */
  sessionId: string;
  /** When the sign-out was asked for, in epoch milliseconds. */
  requestedAt: number;
  /**
   * Whether the server answered that the sign-out is incomplete and may be sent
   * again with the same token.
   */
  repeatable: boolean;
}

/**
 * The storage key and lock name for one API.
 *
 * @param baseUrl - The API the session belongs to.
 * @returns The name.
 */
function signOutName(baseUrl: string): string {
  return `webbpulse-auth:sign-out:${baseUrl}`;
}

/**
 * Reads the sign-out still owed to one API, dropping one that is too old or
 * cannot be read.
 *
 * @param baseUrl - The API the session belongs to.
 * @returns The owed sign-out, or null for none or where storage is blocked.
 */
export function readOwedSignOut(baseUrl: string): OwedSignOut | null {
  let value: unknown;
  try {
    const stored = globalThis.localStorage.getItem(signOutName(baseUrl));
    if (stored === null) {
      return null;
    }
    value = JSON.parse(stored);
  } catch {
    return null;
  }
  const sessionId = readField(value, 'sessionId');
  const requestedAt = readField(value, 'requestedAt');
  if (
    typeof sessionId !== 'string' ||
    sessionId === '' ||
    typeof requestedAt !== 'number' ||
    Date.now() - requestedAt > MARKER_LIFETIME_MS
  ) {
    clearOwedSignOut(baseUrl);
    return null;
  }
  return {
    sessionId,
    requestedAt,
    repeatable: readField(value, 'repeatable') === true,
  };
}

/**
 * Saves the sign-out owed to one API. Blocked or full storage saves nothing.
 *
 * @param baseUrl - The API the session belongs to.
 * @param owed - The owed sign-out.
 */
export function saveOwedSignOut(baseUrl: string, owed: OwedSignOut): void {
  try {
    globalThis.localStorage.setItem(signOutName(baseUrl), JSON.stringify(owed));
  } catch {
    return;
  }
}

/**
 * Saves a sign-out as owed before its request is sent, so a page that goes away
 * during the request still leaves it behind.
 *
 * @param baseUrl - The API the session belongs to.
 * @param sessionId - The session being signed out.
 * @returns What to call when the server did not confirm it: an aborted request
 *   puts back what was owed before, any other failure records whether the
 *   request may be repeated. It does nothing when the marker has changed since.
 */
export function beginOwedSignOut(
  baseUrl: string,
  sessionId: string
): (failure: { aborted: boolean; repeatable: boolean }) => void {
  const earlier = readOwedSignOut(baseUrl);
  const owed = { sessionId, requestedAt: Date.now(), repeatable: false };
  saveOwedSignOut(baseUrl, owed);
  return ({ aborted, repeatable }) => {
    const current = readOwedSignOut(baseUrl);
    if (
      current?.sessionId !== owed.sessionId ||
      current.requestedAt !== owed.requestedAt
    ) {
      return;
    }
    if (!aborted) {
      saveOwedSignOut(baseUrl, { ...owed, repeatable });
    } else if (earlier === null) {
      clearOwedSignOut(baseUrl);
    } else {
      saveOwedSignOut(baseUrl, earlier);
    }
  };
}

/**
 * Forgets the sign-out owed to one API.
 *
 * @param baseUrl - The API the session belongs to.
 */
export function clearOwedSignOut(baseUrl: string): void {
  try {
    const name = signOutName(baseUrl);
    if (globalThis.localStorage.getItem(name) !== null) {
      globalThis.localStorage.removeItem(name);
    }
  } catch {
    return;
  }
}

/**
 * The runtime's Web Locks.
 *
 * @returns The lock manager, or null where the runtime has none.
 */
function lockManager(): LockManager | null {
  const locks: LockManager | undefined = currentNavigator()?.locks;
  return locks ?? null;
}

/**
 * Whether an owed sign-out can be kept apart from a sign-in in another tab.
 *
 * @returns True where the runtime has Web Locks.
 */
export function canLockSignOut(): boolean {
  return lockManager() !== null;
}

/**
 * Runs an owed sign-out while no other tab runs one. A sign-in in any tab takes
 * the lock over, which aborts the signal.
 *
 * @param baseUrl - The API the session belongs to.
 * @param needsLock - Whether to run nothing where the lock cannot be had, rather
 *   than run without it.
 * @param run - The work, which must stop when its signal aborts.
 * @returns What `run` answered, or null when it did not run.
 */
export async function withSignOutLock<TResult>(
  baseUrl: string,
  needsLock: boolean,
  run: (signal: AbortSignal) => Promise<TResult>
): Promise<TResult | null> {
  const controller = new AbortController();
  const started: Promise<TResult>[] = [];
  const start = (): Promise<TResult> => {
    const running = run(controller.signal);
    started.push(running);
    return running;
  };
  try {
    await lockManager()?.request(signOutName(baseUrl), start);
  } catch {
    if (started.length > 0) {
      controller.abort();
    }
  }
  const running = started[0];
  if (running !== undefined) {
    return running;
  }
  return needsLock ? null : start();
}

/**
 * Takes the lock over for a sign-in, without waiting for it, so an owed
 * sign-out in any tab stops and none starts until the sign-in settles.
 *
 * @param baseUrl - The API being signed in to.
 * @param signIn - The running sign-in.
 */
export function holdLockForSignIn(
  baseUrl: string,
  signIn: Promise<unknown>
): void {
  const settled = signIn.then(
    () => undefined,
    () => undefined
  );
  lockManager()
    ?.request(signOutName(baseUrl), { steal: true }, () => settled)
    .catch(() => undefined);
}
