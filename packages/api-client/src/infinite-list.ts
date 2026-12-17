/**
 * Infinite scroll over a WebbPulse cursor paged list, built on
 * {@link usePagedList}, and the unstyled count that goes with it. Neither
 * renders any DOM of its own beyond a text node.
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { formatCount, type CountState } from './count.js';
import type { PagedResponse } from './paged-response.js';
import {
  usePagedList,
  type CursorPage,
  type PagedListPollingOptions,
  type PagedListStaticOptions,
  type PageFetchContext,
} from './paged-list.js';
import { serializeQueryKey, type QueryKey } from './refetch-registry.js';

/**
 * Reads one page as the API sends it. `cursor` is undefined for page one and
 * the previous page's `next_cursor` after that.
 */
export type InfinitePageFetcher<T> = (
  cursor: string | undefined,
  context: PageFetchContext
) => Promise<PagedResponse<T>>;

/** The options every {@link useInfiniteList} takes. */
export interface InfiniteListBaseOptions<T> {
  /**
   * Reads one page, typically through `client.get` with
   * `parse: pagedResponseParser(...)`. Read through a ref, so an inline
   * closure is fine.
   */
  fetchPage: InfinitePageFetcher<T>;
  /**
   * The key naming the list, with every filter the fetcher closes over.
   * Changing it aborts the read in flight and starts again from page one.
   */
  queryKey: QueryKey;
  /** When false, nothing is read and the list holds no items. Defaults to true. */
  enabled?: boolean;
  /**
   * The IntersectionObserver `rootMargin` for the sentinel, so the next page
   * is read before the sentinel is actually on screen. Defaults to
   * {@link DEFAULT_INFINITE_ROOT_MARGIN}.
   */
  rootMargin?: string;
  /**
   * The IntersectionObserver root: the scrolling element, or null or absent
   * for the viewport.
   */
  root?: Element | Document | null;
  /**
   * How many rows from the end a virtualiser's rendered range may reach
   * before {@link InfiniteListResult.onRangeChange} reads the next page.
   * Defaults to {@link DEFAULT_INFINITE_RANGE_THRESHOLD}.
   */
  rangeThreshold?: number;
}

/**
 * Options for {@link useInfiniteList}: the shared options, and either a
 * `refetchInterval` with the `getKey` it needs or neither, exactly as for
 * {@link usePagedList}.
 */
export type InfiniteListOptions<T> = InfiniteListBaseOptions<T> &
  (PagedListPollingOptions<T> | PagedListStaticOptions<T>);

/** What {@link useInfiniteList} returns. */
export interface InfiniteListResult<T> extends CountState {
  /** Every row read so far, page one first, or null until page one arrives. */
  items: readonly T[] | null;
  /** True while another page can still be read. */
  hasMore: boolean;
  /** True while page one is in flight. */
  isLoading: boolean;
  /** True while a later page is in flight. */
  isFetchingNext: boolean;
  /**
   * The last failure, or null. While it is set the sentinel and
   * `onRangeChange` read nothing; call `retry` to resume.
   */
  error: unknown;
  /** How many rows have been read so far. */
  loadedCount: number;
  /**
   * The total page one reported, kept while later pages report null. Null
   * when the server did not count.
   */
  total: number | null;
  /** True when `total` is a floor rather than the exact count. */
  totalIsLowerBound: boolean;
  /**
   * A callback ref for the element at the end of the list. When it comes
   * into view, within `rootMargin`, the next page is read, and the next after
   * that while it stays in view.
   */
  sentinelRef: (node: Element | null) => void;
  /**
   * For a virtualiser that mounts no sentinel: call it with the index of the
   * last rendered row. Reads the next page once that index is within
   * `rangeThreshold` rows of the end.
   */
  onRangeChange: (endIndex: number) => void;
  /**
   * Reads the next page now, even after an error. Does nothing while a page
   * is in flight or when `hasMore` is false.
   */
  fetchNext: () => void;
  /**
   * Re-reads whatever failed, page one or the next page, and resumes
   * automatic loading.
   */
  retry: () => void;
  /** Drops every page read and reads page one again. */
  refetch: () => void;
}

/** The sentinel's default `rootMargin`: read ahead by 400 pixels. */
export const DEFAULT_INFINITE_ROOT_MARGIN = '400px';

/** The default number of rows from the end that `onRangeChange` reads at. */
export const DEFAULT_INFINITE_RANGE_THRESHOLD = 10;

/** Page one's count, tagged with the key it was read for. */
interface TotalSnapshot {
  key: string;
  total: number | null;
  totalIsLowerBound: boolean;
}

/**
 * Converts a wire page into the {@link CursorPage} {@link usePagedList} reads.
 *
 * @param page - The page as the API sent it.
 * @returns The rows and the next cursor.
 */
function toCursorPage<T>(page: PagedResponse<T>): CursorPage<T> {
  return { items: page.items, nextCursor: page.next_cursor };
}

/**
 * An infinite list over a WebbPulse cursor paged endpoint. Page one is read on
 * mount; each later page is read when the sentinel comes into view or a
 * virtualiser's range nears the end. At most one request is in flight, and a
 * trigger that arrives meanwhile is ignored. A failure stops automatic loading
 * until `retry` is called; nothing retries on its own.
 *
 * The total comes from page one, the only page the server counts on, and
 * later pages' null totals never replace it. Pass the result to
 * {@link formatCount} or {@link Count} for the "N+" display.
 *
 * @param options - The page fetcher, the list's key, the sentinel's observer
 *   settings, the virtualiser threshold, and the optional page one refetch
 *   interval with its row key.
 * @example
 * ```tsx
 * const list = useInfiniteList({
 *   queryKey: ['issues', teamId],
 *   fetchPage: async (cursor, { signal }) =>
 *     (await client.get('/issues/', {
 *       query: { team_id: teamId, cursor },
 *       signal,
 *       parse: pagedResponseParser(IssueSchema),
 *     })).data,
 * });
 * return (
 *   <>
 *     <h2>Issues (<Count {...list} />)</h2>
 *     {list.items?.map((issue) => <Row key={issue.id} issue={issue} />)}
 *     {list.hasMore && <div ref={list.sentinelRef} />}
 *   </>
 * );
 * ```
 * @returns The rows, the count, and the sentinel ref and range callback that
 *   drive paging.
 */
export function useInfiniteList<T>(
  options: InfiniteListOptions<T>
): InfiniteListResult<T> {
  const {
    fetchPage,
    queryKey,
    enabled = true,
    rootMargin = DEFAULT_INFINITE_ROOT_MARGIN,
    root = null,
    rangeThreshold = DEFAULT_INFINITE_RANGE_THRESHOLD,
  } = options;
  const serializedKey = serializeQueryKey(queryKey);
  const [totalSnapshot, setTotalSnapshot] = useState<TotalSnapshot | null>(
    null
  );

  const list = usePagedList<T>({
    ...options,
    fetchPage: async (cursor, context) => {
      const page = await fetchPage(cursor, context);
      if (cursor === undefined && !context.signal.aborted) {
        setTotalSnapshot({
          key: serializedKey,
          total: page.total,
          totalIsLowerBound: page.total_is_lower_bound,
        });
      }
      return toCursorPage(page);
    },
  });
  const { items, hasMore, isLoading, isFetchingNext, error } = list;
  const { fetchNext, refetch } = list;

  const [sentinel, setSentinel] = useState<Element | null>(null);
  const [sentinelVisible, setSentinelVisible] = useState(false);

  const sentinelRef = useCallback((node: Element | null): void => {
    setSentinel(node);
    if (node === null) {
      setSentinelVisible(false);
    }
  }, []);

  useEffect(() => {
    if (sentinel === null || typeof IntersectionObserver === 'undefined') {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (entry !== undefined) {
          setSentinelVisible(entry.isIntersecting);
        }
      },
      { root, rootMargin }
    );
    observer.observe(sentinel);
    return () => {
      observer.disconnect();
    };
  }, [sentinel, root, rootMargin]);

  const canAutoLoad =
    enabled &&
    items !== null &&
    hasMore &&
    !isLoading &&
    !isFetchingNext &&
    error === null;
  const canAutoLoadRef = useRef(canAutoLoad);
  canAutoLoadRef.current = canAutoLoad;

  useEffect(() => {
    if (sentinelVisible && canAutoLoad) {
      fetchNext();
    }
  }, [sentinelVisible, canAutoLoad, fetchNext]);

  const loadedCount = items === null ? 0 : items.length;
  const loadedCountRef = useRef(loadedCount);
  loadedCountRef.current = loadedCount;
  const thresholdRef = useRef(rangeThreshold);
  thresholdRef.current = rangeThreshold;

  const onRangeChange = useCallback(
    (endIndex: number): void => {
      if (!canAutoLoadRef.current) {
        return;
      }
      if (endIndex >= loadedCountRef.current - 1 - thresholdRef.current) {
        canAutoLoadRef.current = false;
        fetchNext();
      }
    },
    [fetchNext]
  );

  const retry = useCallback((): void => {
    if (items === null) {
      refetch();
      return;
    }
    fetchNext();
  }, [items, refetch, fetchNext]);

  const current =
    enabled && totalSnapshot !== null && totalSnapshot.key === serializedKey
      ? totalSnapshot
      : null;
  const total = current === null ? null : current.total;
  const totalIsLowerBound = current !== null && current.totalIsLowerBound;

  return useMemo(
    () => ({
      items,
      hasMore,
      isLoading,
      isFetchingNext,
      error,
      loadedCount,
      total,
      totalIsLowerBound,
      sentinelRef,
      onRangeChange,
      fetchNext,
      retry,
      refetch,
    }),
    [
      items,
      hasMore,
      isLoading,
      isFetchingNext,
      error,
      loadedCount,
      total,
      totalIsLowerBound,
      sentinelRef,
      onRangeChange,
      fetchNext,
      retry,
      refetch,
    ]
  );
}

/** Props for {@link Count}. */
export interface CountProps extends CountState {
  /** A BCP 47 locale for `Intl.NumberFormat`; the runtime's default when omitted. */
  locale?: string;
  /** True while page one is in flight, when the count is not yet known. */
  isLoading?: boolean;
  /** What to render while `isLoading` is true. Nothing when omitted. */
  placeholder?: ReactNode;
}

/**
 * The unstyled count for a paged list: a bare text node formatted by
 * {@link formatCount}, or the placeholder while page one is in flight. Spread
 * a {@link useInfiniteList} result into it.
 *
 * @param props - The count state, the optional locale, and the placeholder.
 * @example
 * ```tsx
 * <Count {...list} placeholder="…" />
 * ```
 * @returns The formatted count as text, or the placeholder.
 */
export function Count(props: CountProps): ReactNode {
  const { locale, isLoading = false, placeholder = null } = props;
  if (isLoading) {
    return placeholder;
  }
  return formatCount(props, locale);
}
