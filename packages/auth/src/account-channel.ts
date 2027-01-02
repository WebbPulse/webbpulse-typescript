/**
 * Tells the other tabs of one origin that the browser's session moved to a
 * different account, so each tab still tied to the earlier account can end.
 */

import { callMethod, isRecord, readField } from './guards.js';

/** The `type` of the one message this channel carries. */
const ACCOUNT_CHANGED = 'account-changed';

/** An open channel to the other tabs. */
export interface AccountChannel {
  /**
   * Tells every other tab that `accountId` no longer holds the session.
   *
   * @param accountId - The account whose session was replaced.
   */
  announce(accountId: string): void;
  /** Stops listening and sending. */
  close(): void;
}

/**
 * Opens the channel shared by every client of one API in this origin.
 *
 * @param baseUrl - The API the clients talk to, which scopes the channel.
 * @param onAccountReplaced - Called with the replaced account when another tab
 *   announces one.
 * @returns The channel, or null where the runtime has no `BroadcastChannel` or
 *   refuses to open one.
 */
export function openAccountChannel(
  baseUrl: string,
  onAccountReplaced: (accountId: string) => void
): AccountChannel | null {
  if (typeof globalThis.BroadcastChannel !== 'function') {
    return null;
  }
  let channel: BroadcastChannel;
  try {
    channel = new globalThis.BroadcastChannel(`webbpulse-auth:${baseUrl}`);
  } catch {
    return null;
  }
  channel.onmessage = (event: MessageEvent<unknown>): void => {
    const accountId = readField(event.data, 'accountId');
    if (
      readField(event.data, 'type') === ACCOUNT_CHANGED &&
      typeof accountId === 'string'
    ) {
      onAccountReplaced(accountId);
    }
  };
  if (isRecord(channel)) {
    callMethod(channel, 'unref');
  }
  return {
    announce: (accountId: string): void => {
      channel.postMessage({ type: ACCOUNT_CHANGED, accountId });
    },
    close: (): void => {
      channel.close();
    },
  };
}
