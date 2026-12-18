/**
 * Catches empty-value text, such as "No project" or "Unknown", that a component
 * renders while its data is still loading. The helpers hold every `fetch`
 * pending, or rely on the pending gates a test hands them, render the
 * component, wait past the loading indicator's show delay and look for text
 * that claims the data is empty when it has not arrived.
 *
 * The helpers are opt-in: they run only in the tests that call them.
 *
 * @packageDocumentation
 */

import { act, render, type RenderResult } from '@testing-library/react';
import { vi } from 'vitest';

/** The element or fragment a test hands to Testing Library's `render`. */
export type PendingUi = Parameters<typeof render>[0];

/** The render options Testing Library's `render` accepts, such as `wrapper`. */
export type PendingRenderOptions = NonNullable<Parameters<typeof render>[1]>;

/**
 * How long a loading indicator waits before it shows, in milliseconds. The
 * helpers wait one millisecond past it by default.
 */
export const DEFAULT_SHOW_DELAY_MS = 150;

/**
 * The patterns that count as empty-value text by default. Each is matched
 * against the whole, whitespace-collapsed text of one element: "No project",
 * "No open issues", "Unknown", "None" and "N/A".
 */
export const DEFAULT_PLACEHOLDER_PATTERNS: readonly RegExp[] = [
  /^no\s+[a-z][\w-]*(?:\s+[a-z][\w-]*){0,2}\.?$/i,
  /^unknown\.?$/i,
  /^none\.?$/i,
  /^n\/a$/i,
];

/** The dashes that count as empty-value text when they fill a whole cell. */
export const CELL_DASHES: readonly string[] = ['\u2014', '\u2013', '-'];

/** The selector for the elements whose whole content can be a dash. */
const CELL_SELECTOR = 'td, th, dd, [role="cell"], [role="gridcell"]';

/**
 * A promise a test settles by hand, for holding a mocked API call pending.
 * Return `promise` from a `vi.mock`-ed function, run the pending check, then
 * call `release` or `reject` to let the data arrive.
 *
 * @template T - The value the mocked call resolves with.
 */
export interface PendingGate<T> {
  /** The promise to return from the mocked call. */
  readonly promise: Promise<T>;
  /** Whether `release` or `reject` has been called. */
  readonly settled: boolean;
  /**
   * Resolves the promise. Calls after the gate has settled are ignored.
   *
   * @param value - The value the mocked call resolves with.
   */
  release(value: T): void;
  /**
   * Rejects the promise. Calls after the gate has settled are ignored.
   *
   * @param error - The reason the mocked call rejects with.
   */
  reject(error: unknown): void;
}

/**
 * Creates a gate whose promise stays pending until the test settles it.
 *
 * @template T - The value the mocked call resolves with.
 * @returns The gate, unsettled.
 */
export function createPendingGate<T>(): PendingGate<T> {
  let resolvePromise: (value: T) => void = () => undefined;
  let rejectPromise: (error: unknown) => void = () => undefined;
  let settled = false;
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });
  return {
    promise,
    get settled() {
      return settled;
    },
    release(value: T) {
      if (settled) {
        return;
      }
      settled = true;
      resolvePromise(value);
    },
    reject(error: unknown) {
      if (settled) {
        return;
      }
      settled = true;
      rejectPromise(error);
    },
  };
}

/** Options for the pending-placeholder helpers. */
export interface PlaceholderWhilePendingOptions {
  /**
   * The patterns that count as empty-value text. They replace
   * `DEFAULT_PLACEHOLDER_PATTERNS`; spread the defaults to extend them.
   */
  readonly pendingText?: readonly RegExp[];
  /** Exact strings that also count as empty-value text, case-sensitive. */
  readonly extraText?: readonly string[];
  /** Whether a cell holding only a dash counts. Defaults to true. */
  readonly cellDash?: boolean;
  /** The show delay to wait past, in milliseconds. Defaults to 150. */
  readonly showDelayMs?: number;
  /** Options passed through to Testing Library's `render`. */
  readonly renderOptions?: PendingRenderOptions;
  /**
   * The gate, or gates, holding the component's mocked API calls pending.
   * When given, the helpers leave the global `fetch` alone and fail if any
   * gate has already settled.
   */
  readonly pending?: PendingGate<unknown> | readonly PendingGate<unknown>[];
}

/** One element showing empty-value text while data was pending. */
export interface PlaceholderMatch {
  /** The element's whitespace-collapsed text. */
  readonly text: string;
  /** The element whose text matched. */
  readonly element: Element;
}

/** What `reportPlaceholderWhilePending` found. */
export interface PlaceholderReport {
  /** The elements that showed empty-value text, in document order. */
  readonly matches: readonly PlaceholderMatch[];
  /**
   * The render result, with every `fetch` it started, or every gate it was
   * given, still pending.
   */
  readonly result: RenderResult;
}

/**
 * Collapses whitespace in an element's text and trims it.
 *
 * @param element - The element to read.
 * @returns The element's normalized text.
 */
function normalizedText(element: Element): string {
  return (element.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * Builds the test that decides whether a piece of text is empty-value text.
 *
 * @param options - The helper options.
 * @returns A predicate over an element and its normalized text.
 */
function placeholderTest(
  options: PlaceholderWhilePendingOptions
): (element: Element, text: string) => boolean {
  const patterns = options.pendingText ?? DEFAULT_PLACEHOLDER_PATTERNS;
  const extra = new Set(options.extraText ?? []);
  const cellDash = options.cellDash ?? true;
  return (element, text) =>
    text !== '' &&
    (extra.has(text) ||
      patterns.some((pattern) => {
        pattern.lastIndex = 0;
        return pattern.test(text);
      }) ||
      (cellDash &&
        CELL_DASHES.includes(text) &&
        element.matches(CELL_SELECTOR)));
}

/**
 * Finds the elements under a root whose whole text is empty-value text. When
 * an element and a descendant both match with the same text, only the
 * innermost one is reported.
 *
 * @param root - The element to search, itself included.
 * @param options - The patterns to look for.
 * @returns The matching elements in document order.
 */
export function findPlaceholderText(
  root: Element,
  options: PlaceholderWhilePendingOptions = {}
): PlaceholderMatch[] {
  const isPlaceholder = placeholderTest(options);
  const elements = [root, ...Array.from(root.querySelectorAll('*'))];
  const matched = elements.filter(
    (element) =>
      element.tagName !== 'SCRIPT' &&
      element.tagName !== 'STYLE' &&
      isPlaceholder(element, normalizedText(element))
  );
  return matched
    .filter(
      (element) =>
        !matched.some(
          (other) =>
            other !== element &&
            element.contains(other) &&
            normalizedText(other) === normalizedText(element)
        )
    )
    .map((element) => ({ text: normalizedText(element), element }));
}

/**
 * Builds an abort error the way `fetch` rejects when its signal aborts.
 *
 * @param signal - The aborted signal.
 * @returns The signal's reason when it is an Error, or a DOMException named
 *   `AbortError`.
 */
function abortReason(signal: AbortSignal): Error {
  const reason: unknown = signal.reason;
  return reason instanceof Error
    ? reason
    : new DOMException('The operation was aborted.', 'AbortError');
}

/**
 * A `fetch` that never settles, except that it rejects when its request is
 * aborted, so a component that cancels on unmount does not leak.
 *
 * @param input - The request or URL.
 * @param init - The request options.
 * @returns A promise that settles only if the request is aborted.
 */
function pendingFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const signal =
    init?.signal ?? (input instanceof Request ? input.signal : undefined);
  return new Promise<Response>((_resolve, reject) => {
    if (!signal) {
      return;
    }
    if (signal.aborted) {
      reject(abortReason(signal));
      return;
    }
    signal.addEventListener(
      'abort',
      () => {
        reject(abortReason(signal));
      },
      { once: true }
    );
  });
}

/**
 * Replaces the global `fetch` with one that never settles.
 *
 * @returns A function that restores the original `fetch`.
 */
function holdFetchPending(): () => void {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'fetch');
  Object.defineProperty(globalThis, 'fetch', {
    configurable: true,
    writable: true,
    value: pendingFetch,
  });
  return () => {
    if (original) {
      Object.defineProperty(globalThis, 'fetch', original);
    } else {
      Reflect.deleteProperty(globalThis, 'fetch');
    }
  };
}

/**
 * Checks that the gates a test passed are all still pending, so the check
 * runs against a loading state.
 *
 * @param pending - The gate or gates from the options.
 * @throws Error when a gate has already settled.
 */
function assertGatesPending(
  pending: PendingGate<unknown> | readonly PendingGate<unknown>[]
): void {
  const gates: readonly PendingGate<unknown>[] = Array.isArray(pending)
    ? pending
    : [pending];
  if (gates.some((gate) => gate.settled)) {
    throw new Error(
      'A pending gate was already settled before the check; create a fresh gate with createPendingGate for each check.'
    );
  }
}

/**
 * Waits past the show delay inside `act`, advancing Vitest's fake timers when
 * the test has them installed and waiting in real time otherwise.
 *
 * @param delayMs - How long to wait, in milliseconds.
 */
async function waitPastShowDelay(delayMs: number): Promise<void> {
  await act(async () => {
    if (vi.isFakeTimers()) {
      await vi.advanceTimersByTimeAsync(delayMs);
      return;
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, delayMs);
    });
  });
}

/**
 * Renders a component with every `fetch` held pending, waits past the show
 * delay and reports the empty-value text it shows, logging each match with
 * `console.warn` instead of failing. Use it to sweep a page before making the
 * check a gate. The global `fetch` is restored before it returns; the requests
 * the component started stay pending. With the `pending` option it leaves
 * `fetch` alone and relies on the given gates to hold the data pending.
 *
 * @param ui - The component to render.
 * @param options - The patterns, show delay, render options and gates.
 * @returns The matches and the render result.
 * @throws Error when a gate in `pending` has already settled.
 */
export async function reportPlaceholderWhilePending(
  ui: PendingUi,
  options: PlaceholderWhilePendingOptions = {}
): Promise<PlaceholderReport> {
  if (options.pending) {
    assertGatesPending(options.pending);
  }
  const restore = options.pending ? () => undefined : holdFetchPending();
  try {
    const result = options.renderOptions
      ? render(ui, options.renderOptions)
      : render(ui);
    await waitPastShowDelay((options.showDelayMs ?? DEFAULT_SHOW_DELAY_MS) + 1);
    const matches = findPlaceholderText(result.baseElement, options);
    for (const match of matches) {
      console.warn(
        `Empty-value text "${match.text}" rendered while data was pending.`
      );
    }
    return { matches, result };
  } finally {
    restore();
  }
}

/**
 * Renders a component with every `fetch` held pending, waits past the show
 * delay and fails if it shows empty-value text such as "No project",
 * "Unknown", "None", "N/A" or a cell holding only a dash. A component should
 * show a loading state until its data arrives, and only then say the data is
 * empty. The global `fetch` is restored before it returns. With the `pending`
 * option it leaves `fetch` alone and relies on the given gates instead, for
 * components whose API modules are mocked with `vi.mock`.
 *
 * @param ui - The component to render.
 * @param options - The patterns, show delay, render options and gates.
 * @returns The render result, with every `fetch` it started, or every gate it
 *   was given, still pending.
 * @throws Error listing the empty-value text when any is shown, or when a
 *   gate in `pending` has already settled.
 */
export async function expectNoPlaceholderWhilePending(
  ui: PendingUi,
  options: PlaceholderWhilePendingOptions = {}
): Promise<RenderResult> {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  let report: PlaceholderReport;
  try {
    report = await reportPlaceholderWhilePending(ui, options);
  } finally {
    warn.mockRestore();
  }
  if (report.matches.length > 0) {
    const found = report.matches.map((match) => `"${match.text}"`).join(', ');
    throw new Error(
      `Expected no empty-value text while data was pending, but found ${found}. Show a loading state until the data arrives.`
    );
  }
  return report.result;
}
