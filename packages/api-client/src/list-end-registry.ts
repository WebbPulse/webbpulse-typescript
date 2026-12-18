/**
 * The count of list-end triggers whose observer is live, shared by
 * {@link useListEndTrigger} and the `@webbpulse/api-client/testing` helpers.
 * Framework free, so the testing entry pulls in no React.
 */

/** How many triggers are observing right now. */
let attachedTriggers = 0;

/** Callbacks told whenever the count changes. */
const listeners = new Set<() => void>();

/** Tells every listener the count changed. */
function notify(): void {
  for (const listener of [...listeners]) {
    listener();
  }
}

/**
 * Records one more trigger as observing.
 *
 * @returns Records that trigger as no longer observing. Calling it again does
 *   nothing.
 */
export function markListEndTriggerAttached(): () => void {
  attachedTriggers += 1;
  notify();
  let detached = false;
  return () => {
    if (detached) {
      return;
    }
    detached = true;
    attachedTriggers -= 1;
    notify();
  };
}

/**
 * Reads how many list-end triggers are observing.
 *
 * @returns The number of attached triggers.
 */
export function attachedListEndTriggerCount(): number {
  return attachedTriggers;
}

/**
 * Calls `listener` whenever a trigger attaches or detaches.
 *
 * @param listener - Told after every change to the count.
 * @returns Stops the listener.
 */
export function subscribeToListEndTriggers(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
