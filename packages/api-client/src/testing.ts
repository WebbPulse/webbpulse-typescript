/**
 * Test helpers for products that page with `useListEndTrigger` or
 * `useInfiniteList`. Runner agnostic: nothing here imports vitest, jest, React
 * or a testing library. A separate entry point, so none of it reaches an
 * application bundle.
 *
 * @packageDocumentation
 */

import {
  attachedListEndTriggerCount,
  subscribeToListEndTriggers,
} from './list-end-registry.js';

export { attachedListEndTriggerCount } from './list-end-registry.js';

/** How long {@link waitForListEndTrigger} waits when `timeoutMs` is not given. */
export const DEFAULT_LIST_END_WAIT_MS = 1_000;

/** Options for {@link waitForListEndTrigger}. */
export interface WaitForListEndTriggerOptions {
  /** How many triggers must be attached. Defaults to 1. */
  count?: number;
  /**
   * Milliseconds to wait before rejecting. Defaults to
   * {@link DEFAULT_LIST_END_WAIT_MS}.
   */
  timeoutMs?: number;
}

/**
 * Resolves once at least `count` list-end triggers have a live observer, so a
 * test's scroll or intersect does not fire before the observer exists. A page
 * renders its rows before React runs the effect that starts the observer;
 * firing straight after the rows appear can find nothing watching.
 *
 * It listens rather than polls, so it settles under fake timers too, though
 * the timeout then only fires when the timers advance.
 *
 * @param options - How many triggers to wait for, and for how long.
 * @example
 * ```ts
 * render(<IssueList />);
 * await screen.findByText('50+ issues');
 * await waitForListEndTrigger();
 * act(() => {
 *   fakeObserver.fire(true);
 * });
 * ```
 * @returns A promise that resolves once enough triggers are attached.
 * @throws Rejects with an `Error` when fewer than `count` triggers are
 *   attached after `timeoutMs`.
 */
export function waitForListEndTrigger(
  options: WaitForListEndTriggerOptions = {}
): Promise<void> {
  const { count = 1, timeoutMs = DEFAULT_LIST_END_WAIT_MS } = options;
  if (attachedListEndTriggerCount() >= count) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    const stop = subscribeToListEndTriggers(() => {
      if (attachedListEndTriggerCount() >= count) {
        clearTimeout(timer);
        stop();
        resolve();
      }
    });
    const timer = setTimeout(() => {
      stop();
      reject(
        new Error(
          `Expected ${String(count)} attached list-end trigger(s) within ${String(timeoutMs)}ms, found ${String(attachedListEndTriggerCount())}.`
        )
      );
    }, timeoutMs);
  });
}
