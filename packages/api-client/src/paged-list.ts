/**
 * Cursor paged lists for React. A list view draws page one the moment it
 * arrives and reads later pages only when asked; draining every page is a
 * separate, explicit hook that has to say why it needs the whole set.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  setPolledQueryData,
  usePolledQuery,
  type PolledQueryContext,
  type TypedPolledQueryOptions,
} from './react.js';
import {
  serializeQueryKey,
  subscribeToRefetch,
  type QueryKey,
} from './refetch-registry.js';

/** What a page fetcher receives alongside the cursor. */
export interface PageFetchContext {
  /**
   * Aborts when the list is superseded by a key change, a refetch or unmount.
   * Pass it straight to the client.
   */
  signal: AbortSignal;
}

/**
 * One page of a cursor paged list. Map the backend's body into it, for
 * example `{ items: body.issues, nextCursor: body.next_cursor }`. A null,
 * undefined or empty `nextCursor` means this was the last page.
 */
export interface CursorPage<T> {
  /** The rows on this page, in order. */
  items: readonly T[];
  /** The cursor that reads the page after this one, or nothing at the end. */
  nextCursor: string | null | undefined;
}

/**
 * Reads one page. `cursor` is undefined for page one and the previous page's
 * `nextCursor` after that.
 */
export type PageFetcher<T> = (
  cursor: string | undefined,
  context: PageFetchContext
) => Promise<CursorPage<T>>;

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
   */
  queryKey: QueryKey;
  /** When false, nothing is read and the list holds no items. Defaults to true. */
  enabled?: boolean;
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
   */
  refetchInterval: number;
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

/**
 * Why a caller needs every page rather than the first. A string literal union
 * on purpose: adding a reason is a reviewed change to this package, not a
 * free-text escape hatch at the call site.
 *
 * - `export`: writing the whole set to a file or the clipboard.
 * - `bulk-edit`: applying one change to every matching row.
 * - `client-side-aggregate`: a count, sum or chart the backend cannot compute.
 * - `completeness-critical`: a view that is wrong, not merely short, when
 *   rows are missing, such as a picker that must offer every option.
 */
export type FullFetchReason =
  'export' | 'bulk-edit' | 'client-side-aggregate' | 'completeness-critical';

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

interface PagedState<T> {
  key: string;
  status: PagedStatus;
  items: readonly T[] | null;
  cursor: string | undefined;
  error: unknown;
  pageCount: number;
}

/**
 * The state a key starts in, before its first page is read.
 *
 * @param key - The serialised query key.
 * @param enabled - Whether the list reads at all.
 * @returns The starting state.
 */
function initialState<T>(key: string, enabled: boolean): PagedState<T> {
  return {
    key,
    status: enabled ? 'loading' : 'disabled',
    items: null,
    cursor: undefined,
    error: null,
    pageCount: 0,
  };
}

/**
 * The cursor to read next, or undefined when the list has ended. A page that
 * hands back the cursor it was read with also ends the list, so a backend that
 * repeats itself cannot spin the drain forever.
 *
 * @param page - The page just read.
 * @param usedCursor - The cursor that page was read with.
 * @returns The next cursor, or undefined at the end.
 */
function nextCursorOf<T>(
  page: CursorPage<T>,
  usedCursor: string | undefined
): string | undefined {
  const next = page.nextCursor;
  if (typeof next !== 'string' || next === '' || next === usedCursor) {
    return undefined;
  }
  return next;
}

/** The page one rows a refetch tick read, tagged with the key it was read for. */
interface HeadSnapshot<T> {
  key: string;
  items: readonly T[];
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
 * Appends a later page to the rows held. With a `getKey`, a row the page
 * repeats replaces the one held in place rather than appearing twice.
 *
 * @param held - The rows read so far.
 * @param page - The rows of the page just read.
 * @param getKey - The row identity, or undefined to append as is.
 * @returns The combined rows.
 */
function appendPage<T>(
  held: readonly T[],
  page: readonly T[],
  getKey: ((item: T) => string) | undefined
): readonly T[] {
  if (getKey === undefined) {
    return [...held, ...page];
  }
  const incoming = new Map<string, T>();
  for (const item of page) {
    incoming.set(getKey(item), item);
  }
  const replaced = new Set<string>();
  const kept = held.map((item) => {
    const key = getKey(item);
    const update = incoming.get(key);
    if (update === undefined) {
      return item;
    }
    replaced.add(key);
    return update;
  });
  const appended: T[] = [];
  for (const [key, item] of incoming) {
    if (!replaced.has(key)) {
      appended.push(item);
    }
  }
  return [...kept, ...appended];
}

/**
 * Merges a fresh read of page one into the rows held: rows with a new key go
 * on top in page-one order, rows already held are replaced in place, and every
 * other row stays where it is.
 *
 * @param held - The rows read so far, across every page.
 * @param head - The rows of the fresh page one.
 * @param getKey - The row identity.
 * @returns The merged rows, or `held` itself when nothing changed.
 */
function mergeHead<T>(
  held: readonly T[],
  head: readonly T[],
  getKey: (item: T) => string
): readonly T[] {
  const incoming = new Map<string, T>();
  for (const item of head) {
    incoming.set(getKey(item), item);
  }
  const heldKeys = new Set<string>();
  let changed = false;
  const kept = held.map((item) => {
    const key = getKey(item);
    heldKeys.add(key);
    const update = incoming.get(key);
    if (update === undefined || update === item) {
      return item;
    }
    changed = true;
    return update;
  });
  const added: T[] = [];
  for (const [key, item] of incoming) {
    if (!heldKeys.has(key)) {
      added.push(item);
    }
  }
  if (added.length === 0 && !changed) {
    return held;
  }
  return [...added, ...kept];
}

/**
 * A cursor paged list that draws page one as soon as it resolves and reads
 * each later page only when `fetchNext` is called. Page two is never requested
 * on its own: wire `fetchNext` to a "Load more" button or a scroll sentinel.
 *
 * With `refetchInterval`, page one is read again on that interval through
 * {@link usePolledQuery}, which pauses while the document is hidden, and the
 * fresh rows are merged in by `getKey` without touching later pages, the
 * cursor or `hasMore`. A tick never reads past page one, and one in flight is
 * aborted when the key changes, the list reloads or the hook unmounts.
 *
 * @param options - The page fetcher, the list's key, whether it is enabled,
 *   and the optional page one refetch interval with its row key.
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
  const { fetchPage, queryKey, enabled = true, getKey } = options;
  const refetchInterval =
    options.refetchInterval !== undefined && options.refetchInterval > 0
      ? options.refetchInterval
      : undefined;
  const serializedKey = serializeQueryKey(queryKey);

  const fetchPageRef = useRef(fetchPage);
  fetchPageRef.current = fetchPage;
  const getKeyRef = useRef(getKey);
  getKeyRef.current = getKey;
  const pollingRef = useRef(refetchInterval !== undefined);
  pollingRef.current = refetchInterval !== undefined;
  const appliedHead = useRef<HeadSnapshot<T> | null>(null);

  const [stored, setStored] = useState<PagedState<T>>(() =>
    initialState(serializedKey, enabled)
  );
  const state =
    stored.key === serializedKey && (stored.status === 'disabled') === !enabled
      ? stored
      : initialState<T>(serializedKey, enabled);
  const stateRef = useRef(state);
  stateRef.current = state;

  const controller = useRef<AbortController | undefined>(undefined);
  const [reloads, setReloads] = useState(0);

  const read = useCallback(
    async (key: string, cursor: string | undefined): Promise<void> => {
      controller.current?.abort();
      const own = new AbortController();
      controller.current = own;
      try {
        const page = await fetchPageRef.current(cursor, {
          signal: own.signal,
        });
        if (own.signal.aborted) {
          return;
        }
        if (cursor === undefined && pollingRef.current) {
          const snapshot: HeadSnapshot<T> = { key, items: page.items };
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
            cursor: nextCursorOf(page, cursor),
            error: null,
            pageCount: base.pageCount + 1,
          };
        });
      } catch (thrown) {
        if (own.signal.aborted) {
          return;
        }
        setStored((previous) => {
          const base =
            previous.key === key ? previous : initialState<T>(key, true);
          return { ...base, key, status: 'idle', error: thrown };
        });
      } finally {
        if (controller.current === own) {
          controller.current = undefined;
        }
      }
    },
    []
  );

  useEffect(() => {
    if (!enabled) {
      setStored(initialState<T>(serializedKey, false));
      return;
    }
    setStored(initialState<T>(serializedKey, true));
    void read(serializedKey, undefined);
    return () => {
      controller.current?.abort();
      controller.current = undefined;
    };
  }, [enabled, serializedKey, reloads, read]);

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

  const fetchHead = useCallback(
    async ({ signal }: PolledQueryContext): Promise<HeadSnapshot<T>> => {
      const page = await fetchPageRef.current(undefined, { signal });
      return { key: serializedKey, items: page.items };
    },
    [serializedKey]
  );
  const headOptions: TypedPolledQueryOptions<HeadSnapshot<T>> =
    refetchInterval === undefined
      ? { enabled: false }
      : {
          enabled: enabled && state.items !== null,
          intervalMs: refetchInterval,
          queryKey: headKeyOf(serializedKey),
        };
  const head = usePolledQuery(fetchHead, headOptions).data;

  useEffect(() => {
    const keyOf = getKeyRef.current;
    if (head === null || keyOf === undefined || head === appliedHead.current) {
      return;
    }
    appliedHead.current = head;
    setStored((previous) => {
      if (previous.key !== head.key || previous.items === null) {
        return previous;
      }
      const merged = mergeHead(previous.items, head.items, keyOf);
      return merged === previous.items
        ? previous
        : { ...previous, items: merged };
    });
  }, [head]);

  const { items, status, cursor, error, pageCount } = state;
  return useMemo(
    () => ({
      items,
      hasMore: items !== null && cursor !== undefined,
      isLoading: status === 'loading',
      isFetchingNext: status === 'fetching-next',
      error,
      pageCount,
      fetchNext,
      refetch,
    }),
    [items, cursor, status, error, pageCount, fetchNext, refetch]
  );
}

/**
 * Reads every page of a cursor paged list, one after another, and returns the
 * rows only once the last page has arrived. This is the one shared way to
 * drain a list, and it costs a request per page before anything draws, so it
 * demands a {@link FullFetchReason}. A list view should use
 * {@link usePagedList} instead.
 *
 * With `refetchInterval`, page one is read again on that interval exactly as
 * {@link usePagedList} does it: the fresh rows are merged in by `getKey`, the
 * later pages already drained stay as they are, and ticks pause while the
 * document is hidden. A tick never re-drains the later pages.
 *
 * @param options - The reason, the page fetcher, the list's key, whether it
 *   is enabled, and the optional page one refetch interval with its row key.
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
  const list = usePagedList(options);
  const { items, hasMore, isLoading, isFetchingNext, error, pageCount } = list;
  const { fetchNext, refetch } = list;

  const draining = error === null && (isLoading || isFetchingNext || hasMore);
  const complete = error === null && !draining && items !== null;

  useEffect(() => {
    if (error === null && hasMore && !isFetchingNext) {
      fetchNext();
    }
  }, [error, hasMore, isFetchingNext, fetchNext, pageCount]);

  return useMemo(
    () => ({
      items: complete ? items : null,
      isLoading: draining,
      error,
      pageCount,
      refetch,
      reason,
    }),
    [complete, draining, items, error, pageCount, refetch, reason]
  );
}
