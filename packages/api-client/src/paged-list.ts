/**
 * Cursor paged lists for React. A list view draws page one the moment it
 * arrives and reads later pages only when asked; draining every page is a
 * separate, explicit hook that has to say why it needs the whole set.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { AuthTokenProvider } from './client.js';
import {
  appendPage,
  collectPages,
  nextCursorOf,
  pageCountOf,
  type FullFetchReason,
  type PageCount,
  type PageFetcher,
} from './pages.js';
import {
  DEFAULT_CACHE_TIME_MS,
  DEFAULT_POLL_INTERVAL_MS,
  getPolledQueryData,
  isPolledQueryStale,
  prefetchPolledQuery,
  retainPolledQuery,
  setPolledQueryData,
  usePolledQuery,
  type PolledQueryContext,
  type PrefetchPolledQueryOptions,
  type TypedPolledQueryOptions,
} from './react.js';
import {
  invalidateQueries,
  serializeQueryKey,
  subscribeToRefetch,
  type QueryKey,
} from './refetch-registry.js';

export type {
  CursorPage,
  FullFetchReason,
  PageFetchContext,
  PageFetcher,
} from './pages.js';

/** Options shared by {@link usePagedList} and {@link useAllPages}. */
export interface PagedListBaseOptions<T> {
  /** Reads one page. Read through a ref, so an inline closure is fine. */
  fetchPage: PageFetcher<T>;
  /**
   * The key naming the list, with every filter the fetcher closes over, as
   * `['issues', teamId, status]`. Changing it starts again from page one, and
   * invalidating it with `invalidateQueries` or `useMutationWithRefetch`
   * reloads from page one. Compared by its serialisation, so an inline array
   * does not restart anything.
   *
   * The rows read are also kept under this key in the shared
   * {@link usePolledQuery} cache, as a {@link PagedListSnapshot}, so a list
   * mounted again on the key draws them at once, {@link prefetchPagedList}
   * can warm it, and `persistPolledQueryCache` stores it when the key matches
   * one of its prefixes. Give a paged list a key of its own: a
   * `usePolledQuery` on the same key would read the snapshot as its data.
   */
  queryKey: QueryKey;
  /** When false, nothing is read and the list holds no items. Defaults to true. */
  enabled?: boolean;
  /**
   * Milliseconds the rows held in the shared cache stay fresh. A list mounted
   * on a key the cache holds draws those rows without waiting; when they are
   * older than this, or the key was invalidated or restored from persistence,
   * a list without `refetchInterval` reads the same pages again in the
   * background and swaps them in once all have landed, while a list with one
   * marks its page one tick stale, so the tick reads page one at once rather
   * than a full interval later. Defaults to `refetchInterval` when set,
   * and otherwise to {@link DEFAULT_POLL_INTERVAL_MS}.
   */
  staleTimeMs?: number;
  /**
   * Milliseconds the shared cache keeps the rows once no mounted list holds
   * the key. Defaults to {@link DEFAULT_CACHE_TIME_MS}.
   */
  cacheTimeMs?: number;
  /**
   * The auth provider the client was built with. When it exposes
   * `waitForToken`, the first read waits on it, so a list mounted during boot
   * reads with the restored session rather than going out anonymous.
   */
  auth?: Pick<AuthTokenProvider, 'waitForToken'>;
}

/**
 * What the shared {@link usePolledQuery} cache holds under a paged list's key:
 * the rows read, the cursor of the next page and how many pages were read.
 * Plain JSON, so `persistPolledQueryCache` can store it. Write one with
 * `setPolledQueryData` to apply a mutation to a list that is not mounted.
 */
export interface PagedListSnapshot<T> {
  /** Every row read, page one first. */
  items: readonly T[];
  /** The cursor of the page after the last one read, or null at the end. */
  nextCursor: string | null;
  /** How many pages the rows came from. At least 1. */
  pageCount: number;
  /**
   * The cursor the last page was read with, or null for page one, which an
   * `oldest-first` list re-reads on each tick. Absent means page one.
   */
  tailCursor?: string | null;
  /**
   * How many rows match the query, as page one reported it, or null when the
   * server did not count. Absent means not counted.
   */
  total?: number | null;
  /** True when `total` is a floor. Absent means exact. */
  totalIsLowerBound?: boolean;
}

/**
 * Which end of a polled list new rows arrive at, and so which page a tick
 * re-reads. See {@link PagedListPollingOptions.order}.
 */
export type PagedListOrder = 'newest-first' | 'oldest-first';

/** Options for {@link prefetchPagedList}. */
export interface PrefetchPagedListOptions<
  T,
> extends PrefetchPolledQueryOptions {
  /** The list's key, exactly as the hook that will draw it names it. */
  queryKey: QueryKey;
  /** Reads one page; only page one is read. */
  fetchPage: PageFetcher<T>;
}

/**
 * A list that re-reads page one on an interval and merges it in. A row is
 * matched to the one already held by `getKey`, so the key is required.
 */
export interface PagedListPollingOptions<T> {
  /**
   * Milliseconds between re-reads of page one, measured from the end of one
   * read to the start of the next. Each tick reads page one only: rows whose
   * key is new go on top in page-one order, rows already held are replaced in
   * place, and every later page, the stored cursor and `hasMore` stay as they
   * are. Ticks pause while the document is hidden and resume when it is
   * visible again. A failed tick leaves the list as it was. Must be positive.
   *
   * When the fresh page one shares no row with the rows held, rows may be
   * missing between them, so the list starts again from the fresh page: later
   * pages are dropped, a page in flight is aborted, and `fetchNext` reads on
   * from there.
   *
   * A tick also drops the rows it can tell were deleted: a held row the fresh
   * page no longer lists, when it sits within the span that page covers. With
   * `order: 'oldest-first'` the tick reads the last page read instead of page
   * one, as described there.
   */
  refetchInterval: number;
  /**
   * Which end new rows arrive at. `newest-first`, the default, re-reads page
   * one on each tick and puts new rows on top. `oldest-first`, for a list in
   * creation order such as a comment thread, re-reads the last page read on
   * each tick: rows already held are replaced in place, rows it no longer
   * lists are dropped, new rows are appended at the bottom, and when the page
   * has filled and gained a next cursor, `hasMore` turns true so `fetchNext`
   * reads on from there.
   */
  order?: PagedListOrder;
  /**
   * The stable identity of a row, such as its id. Read through a ref, so an
   * inline closure is fine.
   */
  getKey: (item: T) => string;
}

/** A list that never re-reads page one on its own. */
export interface PagedListStaticOptions<T> {
  /** Absent: page one is read once per key, refetch or invalidation. */
  refetchInterval?: undefined;
  /** Absent: a list that does not poll has no tick to order. */
  order?: undefined;
  /**
   * The stable identity of a row. Optional here; when given, a row a later
   * page repeats replaces the one already held instead of appearing twice.
   */
  getKey?: (item: T) => string;
}

/**
 * Options for {@link usePagedList}: the shared options, and either a
 * `refetchInterval` with the `getKey` it needs or neither.
 */
export type PagedListOptions<T> = PagedListBaseOptions<T> &
  (PagedListPollingOptions<T> | PagedListStaticOptions<T>);

/** What {@link usePagedList} returns. */
export interface PagedListResult<T> {
  /**
   * Every row read so far, page one first, or null until page one arrives.
   * Never holds a previous key's rows.
   */
  items: readonly T[] | null;
  /** True while a later page can still be read with `fetchNext`. */
  hasMore: boolean;
  /** True while page one is in flight. */
  isLoading: boolean;
  /** True while a later page is in flight. */
  isFetchingNext: boolean;
  /**
   * The last failure, or null. A failed later page keeps the rows already
   * read and `hasMore`, so calling `fetchNext` again retries it.
   */
  error: unknown;
  /** How many pages have been read for the current key. */
  pageCount: number;
  /**
   * Reads the next page and appends its rows. Does nothing while page one or
   * another page is in flight, or when `hasMore` is false.
   */
  fetchNext: () => void;
  /** Drops every page read and reads page one again. */
  refetch: () => void;
}

/** The option only {@link useAllPages} takes. */
export interface AllPagesReasonOptions {
  /** Why this call site must read every page. Required. */
  reason: FullFetchReason;
}

/**
 * Options for {@link useAllPages}: the shared options, the reason, and either
 * a `refetchInterval` with the `getKey` it needs or neither, exactly as for
 * {@link usePagedList}.
 */
export type AllPagesOptions<T> = PagedListBaseOptions<T> &
  AllPagesReasonOptions &
  (PagedListPollingOptions<T> | PagedListStaticOptions<T>);

/** What {@link useAllPages} returns. */
export interface AllPagesResult<T> {
  /** Every row across every page, or null until the last page arrives. */
  items: readonly T[] | null;
  /** True until the last page arrives or a page fails. */
  isLoading: boolean;
  /** The failure that stopped the drain, or null. */
  error: unknown;
  /** How many pages have been read so far for the current key. */
  pageCount: number;
  /** Drops every page read and drains again from page one. */
  refetch: () => void;
  /** The reason the call site gave, for logging and review. */
  reason: FullFetchReason;
}

type PagedStatus = 'disabled' | 'loading' | 'idle' | 'fetching-next';

/** Which read an error came from: a single page, or a background re-read. */
type FailedRead = 'page' | 'revalidation';

/** What {@link usePagedListState} returns: the public result and the extras. */
export interface PagedListStateResult<T> extends PagedListResult<T> {
  /** The row count page one reported, or null before page one has been read. */
  count: PageCount | null;
  /**
   * Repeats the read that failed: page one, the next page, or the background
   * re-read of the rows held, which stay on screen meanwhile.
   */
  retry: () => void;
}

interface PagedState<T> {
  key: string;
  status: PagedStatus;
  items: readonly T[] | null;
  cursor: string | undefined;
  tailCursor: string | undefined;
  error: unknown;
  failedRead: FailedRead | null;
  pageCount: number;
  count: PageCount | null;
}

/**
 * Whether two counts say the same thing.
 *
 * @param left - One count.
 * @param right - The other.
 * @returns True when they are equal.
 */
function sameCount(left: PageCount | null, right: PageCount | null): boolean {
  return (
    left?.total === right?.total &&
    left?.totalIsLowerBound === right?.totalIsLowerBound
  );
}

/**
 * Whether a cached value is a {@link PagedListSnapshot}. The rows themselves
 * are trusted to be the list's, as a typed `usePolledQuery` trusts its key.
 *
 * @param value - The value the cache holds.
 * @returns True when it has the snapshot's shape.
 */
function isSnapshot<T>(value: unknown): value is PagedListSnapshot<T> {
  return (
    typeof value === 'object' &&
    value !== null &&
    'items' in value &&
    Array.isArray(value.items) &&
    'nextCursor' in value &&
    (value.nextCursor === null || typeof value.nextCursor === 'string') &&
    'pageCount' in value &&
    typeof value.pageCount === 'number' &&
    Number.isInteger(value.pageCount) &&
    value.pageCount > 0 &&
    (!('tailCursor' in value) ||
      value.tailCursor === undefined ||
      value.tailCursor === null ||
      typeof value.tailCursor === 'string') &&
    (!('total' in value) ||
      value.total === undefined ||
      value.total === null ||
      typeof value.total === 'number') &&
    (!('totalIsLowerBound' in value) ||
      value.totalIsLowerBound === undefined ||
      typeof value.totalIsLowerBound === 'boolean')
  );
}

/**
 * The snapshot the shared cache holds for a list, if it can draw from it. A
 * drain only draws a snapshot that reaches the end of the list.
 *
 * @param key - The serialised query key.
 * @param drainAll - Whether the list reads every page.
 * @returns The snapshot, or undefined when there is none to draw.
 */
function readSnapshot<T>(
  key: string,
  drainAll: boolean
): PagedListSnapshot<T> | undefined {
  const value = getPolledQueryData(key);
  if (!isSnapshot<T>(value)) {
    return undefined;
  }
  if (drainAll && value.nextCursor !== null && value.nextCursor !== '') {
    return undefined;
  }
  return value;
}

/**
 * The state a key starts in: drawn from a cached snapshot when there is one,
 * and otherwise before its first page is read.
 *
 * @param key - The serialised query key.
 * @param enabled - Whether the list reads at all.
 * @param snapshot - The cached rows to start from, if any.
 * @returns The starting state.
 */
function initialState<T>(
  key: string,
  enabled: boolean,
  snapshot?: PagedListSnapshot<T>
): PagedState<T> {
  if (enabled && snapshot !== undefined) {
    return {
      key,
      status: 'idle',
      items: snapshot.items,
      cursor:
        snapshot.nextCursor === ''
          ? undefined
          : (snapshot.nextCursor ?? undefined),
      tailCursor: snapshot.tailCursor ?? undefined,
      error: null,
      failedRead: null,
      pageCount: snapshot.pageCount,
      count: pageCountOf(snapshot),
    };
  }
  return {
    key,
    status: enabled ? 'loading' : 'disabled',
    items: null,
    cursor: undefined,
    tailCursor: undefined,
    error: null,
    failedRead: null,
    pageCount: 0,
    count: null,
  };
}

/**
 * The page a refetch tick read, tagged with the key it was read for and the
 * cursor it was read with: null for page one.
 */
interface TickSnapshot<T> {
  key: string;
  cursor: string | null;
  items: readonly T[];
  nextCursor: string | null;
  count: PageCount;
}

/** The first segment of the shared cache key a list's page one ticks use. */
const HEAD_KEY_PREFIX = '@webbpulse/api-client:paged-list-head';

/**
 * The shared cache key a list's page one ticks read under. Distinct from the
 * list's own key, so invalidating the list reloads it rather than ticking.
 *
 * @param key - The list's serialised query key.
 * @returns The key the ticks use.
 */
function headKeyOf(key: string): QueryKey {
  return [HEAD_KEY_PREFIX, key];
}

/**
 * The keys of a page's rows, mapped to the rows.
 *
 * @param rows - The page's rows.
 * @param getKey - The row identity.
 * @returns Each key with its row.
 */
function byKey<T>(
  rows: readonly T[],
  getKey: (item: T) => string
): Map<string, T> {
  const keyed = new Map<string, T>();
  for (const item of rows) {
    keyed.set(getKey(item), item);
  }
  return keyed;
}

/**
 * The index of the last row matching a predicate.
 *
 * @param rows - The rows to search.
 * @param matches - The predicate.
 * @returns The last matching index, or -1 when none matches.
 */
function lastIndexWhere<T>(
  rows: readonly T[],
  matches: (item: T) => boolean
): number {
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    if (matches(rows[index]!)) {
      return index;
    }
  }
  return -1;
}

/**
 * Replaces the held rows the fresh page lists, drops the held rows between
 * `from` and `to` it does not list, and collects the fresh rows not held.
 *
 * @param held - The rows read so far, across every page.
 * @param incoming - The fresh page's rows by key.
 * @param from - The first index of the span the fresh page covers.
 * @param to - The last index of that span, inclusive.
 * @param getKey - The row identity.
 * @returns The kept rows, the fresh rows not held, and whether anything held
 *   changed.
 */
function reconcile<T>(
  held: readonly T[],
  incoming: ReadonlyMap<string, T>,
  from: number,
  to: number,
  getKey: (item: T) => string
): { kept: T[]; added: T[]; changed: boolean } {
  const heldKeys = new Set<string>();
  const kept: T[] = [];
  let changed = false;
  held.forEach((item, index) => {
    const key = getKey(item);
    heldKeys.add(key);
    const update = incoming.get(key);
    if (update === undefined) {
      if (index >= from && index <= to) {
        changed = true;
      } else {
        kept.push(item);
      }
      return;
    }
    if (update !== item) {
      changed = true;
    }
    kept.push(update);
  });
  const added: T[] = [];
  for (const [key, item] of incoming) {
    if (!heldKeys.has(key)) {
      added.push(item);
    }
  }
  return { kept, added, changed };
}

/**
 * Whether a fresh read of page one shares no row with the rows held. Rows may
 * then sit unread between the two, so the fresh page cannot be merged in.
 *
 * @param held - The rows read so far, across every page.
 * @param head - The fresh page one.
 * @param getKey - The row identity.
 * @returns False when the two share a row or both are empty.
 */
function isDisjoint<T>(
  held: readonly T[],
  head: TickSnapshot<T>,
  getKey: (item: T) => string
): boolean {
  if (held.length === 0 && head.items.length === 0) {
    return false;
  }
  const incoming = byKey(head.items, getKey);
  return !held.some((item) => incoming.has(getKey(item)));
}

/**
 * Merges a fresh read of page one into the rows held, for a page that shares a
 * row with them or when both are empty. Rows with a new key go
 * on top in page-one order, rows already held are replaced in place, and a
 * held row page one no longer lists is dropped when it sits above the last
 * held row page one still lists, or anywhere when page one is the whole list
 * and the held rows are too. Rows pushed off page one by new rows are kept.
 *
 * @param held - The rows read so far, across every page.
 * @param head - The fresh page one.
 * @param heldComplete - Whether the held rows reach the end of the list.
 * @param getKey - The row identity.
 * @returns The merged rows, or `held` itself when nothing changed.
 */
function mergeHead<T>(
  held: readonly T[],
  head: TickSnapshot<T>,
  heldComplete: boolean,
  getKey: (item: T) => string
): readonly T[] {
  const incoming = byKey(head.items, getKey);
  const whole = heldComplete && head.nextCursor === null;
  const to = whole
    ? held.length - 1
    : lastIndexWhere(held, (item) => incoming.has(getKey(item)));
  const { kept, added, changed } = reconcile(held, incoming, 0, to, getKey);
  if (added.length === 0 && !changed) {
    return held;
  }
  return [...added, ...kept];
}

/**
 * Merges a fresh read of the last page read into the rows held, for an
 * `oldest-first` list: rows already held are replaced in place, a held row
 * the page no longer lists is dropped when it sits within the span the page
 * covers, and rows with a new key are appended at the bottom in page order.
 *
 * @param held - The rows read so far, across every page.
 * @param tail - The fresh last page.
 * @param getKey - The row identity.
 * @returns The merged rows, or `held` itself when nothing changed.
 */
function mergeTail<T>(
  held: readonly T[],
  tail: TickSnapshot<T>,
  getKey: (item: T) => string
): readonly T[] {
  const incoming = byKey(tail.items, getKey);
  const listed = (item: T): boolean => incoming.has(getKey(item));
  const from = tail.cursor === null ? 0 : held.findIndex(listed);
  const to =
    tail.nextCursor === null ? held.length - 1 : lastIndexWhere(held, listed);
  const { kept, added, changed } =
    from === -1
      ? reconcile(held, incoming, 0, -1, getKey)
      : reconcile(held, incoming, from, to, getKey);
  if (added.length === 0 && !changed) {
    return held;
  }
  return [...kept, ...added];
}

/**
 * The shared body of {@link usePagedList}, {@link useAllPages} and
 * `useInfiniteList`. Internal to the package.
 *
 * @param options - The list's options.
 * @param drainAll - Whether the caller reads every page, which decides how
 *   much a background revalidation reads and which snapshots it can draw.
 * @returns The list's state and controls.
 */
export function usePagedListState<T>(
  options: PagedListOptions<T>,
  drainAll: boolean
): PagedListStateResult<T> {
  const { fetchPage, queryKey, enabled = true, getKey, auth } = options;
  const order = options.order ?? 'newest-first';
  const refetchInterval =
    options.refetchInterval !== undefined && options.refetchInterval > 0
      ? options.refetchInterval
      : undefined;
  const staleTimeMs =
    options.staleTimeMs ?? refetchInterval ?? DEFAULT_POLL_INTERVAL_MS;
  const cacheTimeMs = options.cacheTimeMs ?? DEFAULT_CACHE_TIME_MS;
  const serializedKey = serializeQueryKey(queryKey);

  const fetchPageRef = useRef(fetchPage);
  fetchPageRef.current = fetchPage;
  const getKeyRef = useRef(getKey);
  getKeyRef.current = getKey;
  const authRef = useRef(auth);
  authRef.current = auth;
  const staleTimeRef = useRef(staleTimeMs);
  staleTimeRef.current = staleTimeMs;
  const pollingRef = useRef(refetchInterval !== undefined);
  pollingRef.current = refetchInterval !== undefined;
  const orderRef = useRef(order);
  orderRef.current = order;
  const appliedHead = useRef<TickSnapshot<T> | null>(null);
  const waited = useRef(false);
  const written = useRef<readonly T[] | null>(null);
  const writtenCount = useRef<PageCount | null>(null);

  const [stored, setStored] = useState<PagedState<T>>(() =>
    initialState(
      serializedKey,
      enabled,
      readSnapshot<T>(serializedKey, drainAll)
    )
  );
  const state =
    stored.key === serializedKey && (stored.status === 'disabled') === !enabled
      ? stored
      : initialState<T>(
          serializedKey,
          enabled,
          readSnapshot<T>(serializedKey, drainAll)
        );
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(
    () => retainPolledQuery(serializedKey, cacheTimeMs),
    [serializedKey, cacheTimeMs]
  );

  const controller = useRef<AbortController | undefined>(undefined);
  const [reloads, setReloads] = useState(0);
  const reloadsSeen = useRef(reloads);

  const waitForAuth = useCallback((): Promise<unknown> | undefined => {
    const provider = authRef.current;
    if (waited.current || provider?.waitForToken === undefined) {
      return undefined;
    }
    waited.current = true;
    return provider.waitForToken();
  }, []);

  const read = useCallback(
    async (key: string, cursor: string | undefined): Promise<void> => {
      controller.current?.abort();
      const own = new AbortController();
      controller.current = own;
      try {
        const authWait = waitForAuth();
        if (authWait !== undefined) {
          await authWait;
          own.signal.throwIfAborted();
        }
        const page = await fetchPageRef.current(cursor, {
          signal: own.signal,
        });
        if (own.signal.aborted) {
          return;
        }
        if (
          pollingRef.current &&
          (cursor === undefined || orderRef.current === 'oldest-first')
        ) {
          const snapshot: TickSnapshot<T> = {
            key,
            cursor: cursor ?? null,
            items: page.items,
            nextCursor: nextCursorOf(page, new Set([cursor])) ?? null,
            count: pageCountOf(page),
          };
          appliedHead.current = snapshot;
          setPolledQueryData(headKeyOf(key), snapshot);
        }
        setStored((previous) => {
          const base =
            previous.key === key ? previous : initialState<T>(key, true);
          return {
            key,
            status: 'idle',
            items: appendPage(base.items ?? [], page.items, getKeyRef.current),
            cursor: nextCursorOf(page, new Set([cursor])),
            tailCursor: cursor,
            error: null,
            failedRead: null,
            pageCount: base.pageCount + 1,
            count: cursor === undefined ? pageCountOf(page) : base.count,
          };
        });
      } catch (thrown) {
        if (own.signal.aborted) {
          return;
        }
        setStored((previous) => {
          const base =
            previous.key === key ? previous : initialState<T>(key, true);
          return {
            ...base,
            key,
            status: 'idle',
            error: thrown,
            failedRead: 'page',
          };
        });
      } finally {
        if (controller.current === own) {
          controller.current = undefined;
        }
      }
    },
    [waitForAuth]
  );

  const revalidate = useCallback(
    async (key: string, maxPages: number): Promise<void> => {
      controller.current?.abort();
      const own = new AbortController();
      controller.current = own;
      try {
        await waitForAuth();
        const run = await collectPages(
          fetchPageRef.current,
          own.signal,
          maxPages,
          getKeyRef.current
        );
        if (own.signal.aborted) {
          return;
        }
        setStored((previous) =>
          previous.key === key
            ? {
                key,
                status: 'idle',
                items: run.items,
                cursor: run.nextCursor,
                tailCursor: run.lastCursor,
                error: null,
                failedRead: null,
                pageCount: run.pageCount,
                count: run.count,
              }
            : previous
        );
      } catch (thrown) {
        if (own.signal.aborted) {
          return;
        }
        setStored((previous) =>
          previous.key === key
            ? { ...previous, error: thrown, failedRead: 'revalidation' }
            : previous
        );
      } finally {
        if (controller.current === own) {
          controller.current = undefined;
        }
      }
    },
    [waitForAuth]
  );

  useEffect(() => {
    if (!enabled) {
      setStored(initialState<T>(serializedKey, false));
      return;
    }
    const reloaded = reloadsSeen.current !== reloads;
    reloadsSeen.current = reloads;
    const snapshot = reloaded
      ? undefined
      : readSnapshot<T>(serializedKey, drainAll);
    const next = initialState<T>(serializedKey, true, snapshot);
    stateRef.current = next;
    setStored((previous) => {
      return reloaded && previous.key === serializedKey
        ? { ...next, count: previous.count }
        : next;
    });
    if (snapshot === undefined) {
      void read(serializedKey, undefined);
    } else {
      written.current = snapshot.items;
      writtenCount.current = pageCountOf(snapshot);
      if (isPolledQueryStale(serializedKey, staleTimeRef.current)) {
        if (pollingRef.current) {
          invalidateQueries(headKeyOf(serializedKey));
        } else {
          void revalidate(
            serializedKey,
            drainAll ? Number.POSITIVE_INFINITY : snapshot.pageCount
          );
        }
      }
    }
    return () => {
      controller.current?.abort();
      controller.current = undefined;
    };
  }, [enabled, serializedKey, reloads, read, revalidate, drainAll]);

  useEffect(() => {
    if (
      !enabled ||
      state.status !== 'idle' ||
      state.key !== serializedKey ||
      state.items === null ||
      (state.items === written.current &&
        sameCount(state.count, writtenCount.current))
    ) {
      return;
    }
    written.current = state.items;
    writtenCount.current = state.count;
    const snapshot: PagedListSnapshot<T> = {
      items: state.items,
      nextCursor: state.cursor ?? null,
      pageCount: state.pageCount,
      tailCursor: state.tailCursor ?? null,
      ...(state.count?.total == null ? {} : state.count),
    };
    setPolledQueryData(serializedKey, snapshot, { cacheTimeMs });
  }, [
    enabled,
    serializedKey,
    state.key,
    state.status,
    state.items,
    state.cursor,
    state.tailCursor,
    state.pageCount,
    state.count,
    cacheTimeMs,
  ]);

  const refetch = useCallback((): void => {
    setReloads((count) => count + 1);
  }, []);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    return subscribeToRefetch(serializedKey, refetch);
  }, [enabled, serializedKey, refetch]);

  const fetchNext = useCallback((): void => {
    const current = stateRef.current;
    if (
      current.status !== 'idle' ||
      current.items === null ||
      current.cursor === undefined
    ) {
      return;
    }
    const cursor = current.cursor;
    const next: PagedState<T> = { ...current, status: 'fetching-next' };
    stateRef.current = next;
    setStored(next);
    void read(current.key, cursor);
  }, [read]);

  const retry = useCallback((): void => {
    const current = stateRef.current;
    if (current.items === null) {
      refetch();
      return;
    }
    if (current.failedRead === 'revalidation' && current.status === 'idle') {
      void revalidate(
        current.key,
        drainAll ? Number.POSITIVE_INFINITY : current.pageCount
      );
      return;
    }
    fetchNext();
  }, [refetch, revalidate, fetchNext, drainAll]);

  const fetchHead = useCallback(
    async ({ signal }: PolledQueryContext): Promise<TickSnapshot<T>> => {
      const cursor =
        orderRef.current === 'oldest-first'
          ? stateRef.current.tailCursor
          : undefined;
      const page = await fetchPageRef.current(cursor, { signal });
      return {
        key: serializedKey,
        cursor: cursor ?? null,
        items: page.items,
        nextCursor: nextCursorOf(page, new Set([cursor])) ?? null,
        count: pageCountOf(page),
      };
    },
    [serializedKey]
  );
  const headOptions: TypedPolledQueryOptions<TickSnapshot<T>> =
    refetchInterval === undefined
      ? { enabled: false }
      : {
          enabled: enabled && state.items !== null,
          intervalMs: refetchInterval,
          queryKey: headKeyOf(serializedKey),
          ...(auth === undefined ? {} : { auth }),
        };
  const head = usePolledQuery(fetchHead, headOptions).data;

  useEffect(() => {
    const keyOf = getKeyRef.current;
    if (head === null || keyOf === undefined || head === appliedHead.current) {
      return;
    }
    appliedHead.current = head;
    const current = stateRef.current;
    if (
      orderRef.current === 'newest-first' &&
      head.cursor === null &&
      current.key === head.key &&
      current.items !== null &&
      isDisjoint(current.items, head, keyOf)
    ) {
      controller.current?.abort();
      controller.current = undefined;
      const restarted: PagedState<T> = {
        key: head.key,
        status: 'idle',
        items: head.items,
        cursor: head.nextCursor ?? undefined,
        tailCursor: undefined,
        error: null,
        failedRead: null,
        pageCount: 1,
        count: head.count,
      };
      stateRef.current = restarted;
      setStored(restarted);
      return;
    }
    setStored((previous) => {
      if (previous.key !== head.key || previous.items === null) {
        return previous;
      }
      if (orderRef.current === 'newest-first') {
        if (head.cursor !== null) {
          return previous;
        }
        const merged = mergeHead(
          previous.items,
          head,
          previous.cursor === undefined,
          keyOf
        );
        return merged === previous.items &&
          sameCount(previous.count, head.count)
          ? previous
          : { ...previous, items: merged, count: head.count };
      }
      if (
        head.cursor !== (previous.tailCursor ?? null) ||
        previous.status !== 'idle'
      ) {
        return previous;
      }
      const merged = mergeTail(previous.items, head, keyOf);
      const cursor = head.nextCursor ?? undefined;
      const count = head.cursor === null ? head.count : previous.count;
      return merged === previous.items &&
        cursor === previous.cursor &&
        sameCount(previous.count, count)
        ? previous
        : { ...previous, items: merged, cursor, count };
    });
  }, [head]);

  const { items, status, cursor, error, pageCount, count } = state;
  return useMemo(
    () => ({
      items,
      hasMore: items !== null && cursor !== undefined,
      isLoading: status === 'loading',
      isFetchingNext: status === 'fetching-next',
      error,
      pageCount,
      count,
      fetchNext,
      refetch,
      retry,
    }),
    [items, cursor, status, error, pageCount, count, fetchNext, refetch, retry]
  );
}

/**
 * A cursor paged list that draws page one as soon as it resolves and reads
 * each later page only when `fetchNext` is called. Page two is never requested
 * on its own: wire `fetchNext` to a "Load more" button or a scroll sentinel.
 *
 * The rows read live in the shared {@link usePolledQuery} cache under
 * `queryKey`, so a list mounted again on the key draws them at once, with
 * `isLoading` false and no request in the way, and re-reads them in the
 * background once they are older than `staleTimeMs`. {@link prefetchPagedList}
 * warms the key, and `persistPolledQueryCache` stores it like any query.
 *
 * With `refetchInterval`, page one is read again on that interval through
 * {@link usePolledQuery}, which pauses while the document is hidden, and the
 * fresh rows are merged in by `getKey` without touching later pages, the
 * cursor or `hasMore`. A fresh page one that shares no row with the rows held
 * starts the list again from itself instead. A tick never reads past page one,
 * and one in flight is aborted when the key changes, the list reloads or the
 * hook unmounts.
 *
 * @param options - The page fetcher, the list's key, whether it is enabled,
 *   the cache's freshness and lifetime, the auth provider, and the optional
 *   page one refetch interval with its row key.
 * @example
 * ```ts
 * const { items, hasMore, fetchNext } = usePagedList({
 *   queryKey: ['issues', teamId],
 *   fetchPage: async (cursor, { signal }) => {
 *     const { data } = await client.get<IssuePage>('/issues/', {
 *       query: { team_id: teamId, cursor },
 *       signal,
 *     });
 *     return { items: data.issues, nextCursor: data.next_cursor };
 *   },
 * });
 * ```
 * @returns The rows read so far and the controls to read more.
 */
export function usePagedList<T>(
  options: PagedListOptions<T>
): PagedListResult<T> {
  return usePagedListState(options, false);
}

/**
 * Reads every page of a cursor paged list, one after another, and returns the
 * rows only once the last page has arrived. This is the one shared way to
 * drain a list, and it costs a request per page before anything draws, so it
 * demands a {@link FullFetchReason}. A list view should use
 * {@link usePagedList} instead.
 *
 * The drained rows live in the shared {@link usePolledQuery} cache under
 * `queryKey`, so a drain mounted again on the key returns them at once and
 * re-drains in the background once they are older than `staleTimeMs`,
 * swapping the fresh rows in only when the last page has landed. A cached
 * snapshot that stops short of the last page, such as a prefetched page one,
 * is not drawn.
 *
 * With `refetchInterval`, page one is read again on that interval exactly as
 * {@link usePagedList} does it: the fresh rows are merged in by `getKey`, the
 * later pages already drained stay as they are, and ticks pause while the
 * document is hidden. A tick re-drains the later pages only when the fresh page
 * one shares no row with the rows held, and the old rows stay until it is done.
 *
 * @param options - The reason, the page fetcher, the list's key, whether it
 *   is enabled, the cache's freshness and lifetime, the auth provider, and the
 *   optional page one refetch interval with its row key.
 * @example
 * ```ts
 * const { items } = useAllPages({
 *   reason: 'export',
 *   queryKey: ['issues', teamId, 'export'],
 *   fetchPage: readIssuePage,
 * });
 * ```
 * @returns Every row once the drain completes, and its progress.
 */
export function useAllPages<T>(options: AllPagesOptions<T>): AllPagesResult<T> {
  const { reason } = options;
  const list = usePagedListState(options, true);
  const { items, hasMore, isLoading, isFetchingNext, error, pageCount } = list;
  const { fetchNext, refetch } = list;

  const draining = error === null && (isLoading || isFetchingNext || hasMore);
  const complete = error === null && !draining && items !== null;
  const [settled, setSettled] = useState<readonly T[] | null>(null);
  const shown = items === null ? null : complete ? items : settled;
  if (shown !== settled) {
    setSettled(shown);
  }

  useEffect(() => {
    if (error === null && hasMore && !isFetchingNext) {
      fetchNext();
    }
  }, [error, hasMore, isFetchingNext, fetchNext, pageCount]);

  return useMemo(
    () => ({
      items: error === null ? shown : null,
      isLoading: draining,
      error,
      pageCount,
      refetch,
      reason,
    }),
    [shown, draining, error, pageCount, refetch, reason]
  );
}

/**
 * Warms the shared cache for a paged list, for example on hover or on intent
 * to navigate, so a {@link usePagedList} mounted on the key afterwards draws
 * page one at once. Reads page one only, skips the read when the key holds a
 * snapshot fresher than `staleTimeMs`, and joins a read already in flight.
 * Never rejects: a failed prefetch leaves the list to read for itself.
 *
 * @param options - The list's key and page fetcher, and the freshness,
 *   timeout and lifetime of the warmed entry.
 * @example
 * ```ts
 * onMouseEnter={() =>
 *   void prefetchPagedList({ queryKey: ['issues', teamId], fetchPage: readIssuePage })
 * }
 * ```
 * @returns A promise that settles once the read has.
 */
export function prefetchPagedList<T>(
  options: PrefetchPagedListOptions<T>
): Promise<void> {
  const { queryKey, fetchPage, ...prefetchOptions } = options;
  return prefetchPolledQuery<PagedListSnapshot<T>>(
    queryKey,
    async ({ signal }) => {
      const page = await fetchPage(undefined, { signal });
      return {
        items: page.items,
        nextCursor: nextCursorOf(page, new Set([undefined])) ?? null,
        pageCount: 1,
        ...(page.total == null ? {} : pageCountOf(page)),
      };
    },
    prefetchOptions
  );
}
