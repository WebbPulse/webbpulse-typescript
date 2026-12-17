/**
 * A headless load state machine for React. It turns a query's flags into one
 * of five states so a view renders a loading state, never empty-value text,
 * while data is on its way. It holds no DOM and no styles: each product draws
 * the states in its own design.
 */

import { useEffect, useMemo, useRef, useState } from 'react';

/** How long a load waits before it reads `loading`, when `delayMs` is not given. */
export const DEFAULT_LOAD_STATE_DELAY_MS = 150;

/**
 * Still waiting, and still under the show delay. Render nothing visible, or
 * only reserved space, so a fast load never flashes a spinner.
 */
export interface LoadStateIdlePending {
  /** The state tag. */
  status: 'idle-pending';
}

/** Still waiting, past the show delay. Render the loading state. */
export interface LoadStateLoading {
  /** The state tag. */
  status: 'loading';
}

/** The load failed and no real data is held. */
export interface LoadStateError {
  /** The state tag. */
  status: 'error';
  /** The failure the source reported. */
  error: unknown;
}

/**
 * The load succeeded and there is nothing to show: the data is null or
 * undefined, or `isEmpty` holds for it.
 */
export interface LoadStateEmpty<D> {
  /** The state tag. */
  status: 'empty';
  /** The empty data, or null when the source resolved to nothing. */
  data: D | null;
}

/** The load succeeded with data to show. */
export interface LoadStateReady<D> {
  /** The state tag. */
  status: 'ready';
  /** The resolved data, never null, undefined or placeholder data. */
  data: D;
}

/**
 * What {@link useLoadState} returns. Switch on `status`; `data` is narrowed to
 * the resolved value in the `ready` branch.
 */
export type LoadState<D> =
  | LoadStateIdlePending
  | LoadStateLoading
  | LoadStateError
  | LoadStateEmpty<D>
  | LoadStateReady<D>;

/** Every tag a {@link LoadState} can carry. */
export type LoadStatus = LoadState<unknown>['status'];

/** How {@link useLoadState} classifies and paces a load. */
export interface LoadStateOptions<D> {
  /**
   * Whether resolved, non-null data counts as empty. Defaults to an empty
   * array. Read through a ref, so an inline closure is fine.
   */
  isEmpty?: (data: D) => boolean;
  /**
   * Milliseconds a load stays `idle-pending` before it reads `loading`.
   * Defaults to {@link DEFAULT_LOAD_STATE_DELAY_MS}. Zero or less shows
   * `loading` at once.
   */
  delayMs?: number;
}

/**
 * A query result keyed on `isPending`, which a TanStack Query result satisfies
 * as it is, or the same flags spelled out by hand.
 */
export interface QueryLoadSource<D> {
  /** True until the first data or error arrives. */
  isPending: boolean;
  /** True when the query failed. */
  isError: boolean;
  /** The data, or null or undefined before it arrives. */
  data: D | null | undefined;
  /** The failure, when the query failed. */
  error?: unknown;
  /** True while `data` is placeholder data; counts as still loading. */
  isPlaceholderData?: boolean;
}

/**
 * The flags spelled out by hand, with the options inline:
 * `{ isPending, isError, data, isEmpty, delayMs }`.
 */
export type LoadStateInput<D> = QueryLoadSource<D> & LoadStateOptions<D>;

/** The parts of a `usePolledQuery` result {@link useLoadState} reads. */
export interface PolledLoadSource<D> {
  /** The last successful value, or null before the first one. */
  data: D | null;
  /** The last failure, or null. */
  error: unknown;
  /** True until the first data or error for the current key arrives. */
  isLoading: boolean;
  /** True while `data` is placeholder data; counts as still loading. */
  isPlaceholderData: boolean;
}

/**
 * The parts of a `usePagedList` or `useAllPages` result {@link useLoadState}
 * reads. The rows are the data.
 */
export interface PagedLoadSource<D> {
  /** The rows read so far, or null before page one arrives. */
  items: D | null;
  /** True while page one, or for `useAllPages` the drain, is in flight. */
  isLoading: boolean;
  /** The last failure, or null. */
  error: unknown;
}

/** Any source {@link useLoadState} accepts. */
export type LoadSource<D> =
  LoadStateInput<D> | PolledLoadSource<D> | PagedLoadSource<D>;

/** A source reduced to the flags the state machine reads. */
interface NormalizedSource<D> {
  waiting: boolean;
  failed: boolean;
  error: unknown;
  data: D | null | undefined;
}

const IDLE_PENDING: LoadStateIdlePending = Object.freeze({
  status: 'idle-pending',
});

const LOADING: LoadStateLoading = Object.freeze({ status: 'loading' });

/**
 * The default emptiness test: an empty array.
 *
 * @param data - Resolved, non-null data.
 * @returns True when `data` is an array with no elements.
 */
function isEmptyArray(data: unknown): boolean {
  return Array.isArray(data) && data.length === 0;
}

/**
 * Reduces any accepted source to the flags the state machine reads. Placeholder
 * data counts as waiting, and a failure only counts while no real data is
 * held, so a failed background refetch keeps the data on screen.
 *
 * @param source - The query, polled query or paged list result.
 * @returns The normalized flags.
 */
function normalize<D>(source: LoadSource<D>): NormalizedSource<D> {
  if ('isPending' in source) {
    const placeholder = source.isPlaceholderData === true;
    return {
      waiting: source.isPending || placeholder,
      failed: source.isError && (placeholder || source.data == null),
      error: source.error,
      data: source.data,
    };
  }
  if ('items' in source) {
    const failed = source.error != null;
    return {
      waiting: source.isLoading,
      failed: failed && source.items === null,
      error: source.error,
      data: source.items,
    };
  }
  const failed = source.error != null;
  return {
    waiting: source.isLoading || source.isPlaceholderData,
    failed: failed && (source.isPlaceholderData || source.data === null),
    error: source.error,
    data: source.data,
  };
}

/**
 * Turns a query's state into a {@link LoadState}. While the source is pending,
 * or holds placeholder data, the state is `idle-pending` for the first
 * `delayMs` and `loading` after that, so a fast load never flashes a loading
 * state. Each new wait starts the delay again. Once the source settles it is
 * `error` when it failed with no real data held, `empty` when the data is null
 * or undefined or `isEmpty` holds, and `ready` otherwise. A failed background
 * refetch that keeps data stays `ready`.
 *
 * Accepts a TanStack Query result or the same flags by hand, a
 * `usePolledQuery` result, or a `usePagedList` or `useAllPages` result, whose
 * rows are the data. A disabled polled query or paged list that holds no data
 * reads `empty`.
 *
 * @param source - The query, polled query or paged list result, or the flags
 *   by hand with `isEmpty` and `delayMs` inline.
 * @param options - The emptiness test and the show delay. Wins over the same
 *   fields given inline.
 * @example
 * ```tsx
 * const state = useLoadState(useQuery({ queryKey, queryFn }));
 * switch (state.status) {
 *   case 'idle-pending':
 *     return <Reserved />;
 *   case 'loading':
 *     return <Skeleton />;
 *   case 'error':
 *     return <Failure error={state.error} />;
 *   case 'empty':
 *     return <NoProjects />;
 *   case 'ready':
 *     return <ProjectList projects={state.data} />;
 * }
 * ```
 * @returns The current load state.
 */
export function useLoadState<D>(
  source: LoadStateInput<D>,
  options?: LoadStateOptions<D>
): LoadState<D>;
export function useLoadState<D>(
  source: PolledLoadSource<D>,
  options?: LoadStateOptions<D>
): LoadState<D>;
export function useLoadState<D>(
  source: PagedLoadSource<D>,
  options?: LoadStateOptions<D>
): LoadState<D>;
export function useLoadState<D>(
  source: LoadSource<D>,
  options: LoadStateOptions<D> = {}
): LoadState<D> {
  const inline: LoadStateOptions<D> = 'isPending' in source ? source : {};
  const delayMs =
    options.delayMs ?? inline.delayMs ?? DEFAULT_LOAD_STATE_DELAY_MS;
  const isEmptyRef = useRef(options.isEmpty ?? inline.isEmpty);
  isEmptyRef.current = options.isEmpty ?? inline.isEmpty;

  const { waiting, failed, error, data } = normalize(source);
  const [delayElapsed, setDelayElapsed] = useState(false);

  useEffect(() => {
    if (!waiting || delayMs <= 0) {
      setDelayElapsed(false);
      return;
    }
    const timer = setTimeout(() => {
      setDelayElapsed(true);
    }, delayMs);
    return () => {
      clearTimeout(timer);
      setDelayElapsed(false);
    };
  }, [waiting, delayMs]);

  return useMemo((): LoadState<D> => {
    if (failed) {
      return { status: 'error', error };
    }
    if (waiting) {
      return delayMs <= 0 || delayElapsed ? LOADING : IDLE_PENDING;
    }
    if (data === null || data === undefined) {
      return { status: 'empty', data: null };
    }
    const isEmpty = isEmptyRef.current ?? isEmptyArray;
    return isEmpty(data)
      ? { status: 'empty', data }
      : { status: 'ready', data };
  }, [failed, waiting, delayElapsed, delayMs, error, data]);
}
