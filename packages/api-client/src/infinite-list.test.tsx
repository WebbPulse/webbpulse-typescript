import { act, renderHook, waitFor } from '@testing-library/react';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  expectTypeOf,
  it,
  vi,
} from 'vitest';

import type { PagedResponse } from './paged-response.js';
import {
  clearPolledQueryCache,
  prefetchPagedList,
  useInfiniteList,
  type InfiniteListOptions,
  type PagedListOptions,
  type PageFetchContext,
} from './react.js';

/** A stand-in IntersectionObserver the test drives by hand. */
class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = [];

  readonly callback: IntersectionObserverCallback;
  readonly options: IntersectionObserverInit | undefined;
  readonly targets = new Set<Element>();
  disconnected = false;

  /**
   * Records the observer so the test can reach it.
   *
   * @param callback - The observer callback.
   * @param options - The observer options.
   */
  constructor(
    callback: IntersectionObserverCallback,
    options?: IntersectionObserverInit
  ) {
    this.callback = callback;
    this.options = options;
    FakeIntersectionObserver.instances.push(this);
  }

  /**
   * Starts watching an element.
   *
   * @param target - The element.
   */
  observe(target: Element): void {
    this.targets.add(target);
  }

  /** Stops watching everything. */
  disconnect(): void {
    this.disconnected = true;
    this.targets.clear();
  }

  /**
   * Reports every watched element as entering or leaving view.
   *
   * @param isIntersecting - Whether the elements are in view.
   */
  fire(isIntersecting: boolean): void {
    const entries = [...this.targets].map(
      (target) => ({ isIntersecting, target }) as IntersectionObserverEntry
    );
    this.callback(entries, this as unknown as IntersectionObserver);
  }
}

/**
 * The live observer watching an element, which every test expects one of.
 *
 * @returns The observer.
 */
function liveObserver(): FakeIntersectionObserver {
  const live = FakeIntersectionObserver.instances.filter(
    (observer) => !observer.disconnected && observer.targets.size > 0
  );
  expect(live).toHaveLength(1);
  return live[0]!;
}

/**
 * Builds a fetcher over fixed pages keyed by cursor, page one under undefined.
 * Page one reports `total`; later pages report null.
 *
 * @param pages - The pages, in order. Each links to the next by `c<index>`.
 * @param total - The total page one reports.
 * @returns A spy that resolves the page for the cursor it is given.
 */
function pagesOf(
  pages: readonly (readonly string[])[],
  total: number | null = null
) {
  return vi.fn(
    (
      cursor: string | undefined,
      _context: PageFetchContext
    ): Promise<PagedResponse<string>> => {
      const index = cursor === undefined ? 0 : Number(cursor.slice(1));
      return Promise.resolve({
        items: pages[index] ?? [],
        next_cursor: index + 1 < pages.length ? `c${index + 1}` : null,
        total: index === 0 ? total : null,
        total_is_lower_bound: false,
      });
    }
  );
}

/** A promise with its resolve and reject in hand. */
interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
}

/**
 * Makes a {@link Deferred}.
 *
 * @returns The deferred promise.
 */
function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

/**
 * Builds a page body.
 *
 * @param items - The rows.
 * @param nextCursor - The next cursor.
 * @param total - The total.
 * @returns The page.
 */
function page(
  items: readonly string[],
  nextCursor: string | null,
  total: number | null = null
): PagedResponse<string> {
  return { items, next_cursor: nextCursor, total, total_is_lower_bound: false };
}

beforeEach(() => {
  FakeIntersectionObserver.instances = [];
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
});

afterEach(() => {
  vi.unstubAllGlobals();
  clearPolledQueryCache();
});

describe('useInfiniteList', () => {
  it('reads the next page each time the sentinel comes into view, until the end', async () => {
    const fetchPage = pagesOf([['a', 'b'], ['c'], ['d']]);
    const { result } = renderHook(() =>
      useInfiniteList({
        fetchPage,
        queryKey: ['infinite', 'pages'],
        rootMargin: '123px',
      })
    );
    await waitFor(() => {
      expect(result.current.items).toEqual(['a', 'b']);
    });
    expect(fetchPage).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.sentinelRef(document.createElement('div'));
    });
    const observer = liveObserver();
    expect(observer.options?.rootMargin).toBe('123px');

    act(() => {
      observer.fire(true);
    });
    await waitFor(() => {
      expect(result.current.items).toEqual(['a', 'b', 'c', 'd']);
    });
    expect(fetchPage.mock.calls.map((call) => call[0])).toEqual([
      undefined,
      'c1',
      'c2',
    ]);
    expect(result.current.hasMore).toBe(false);
    expect(result.current.loadedCount).toBe(4);

    act(() => {
      observer.fire(false);
      observer.fire(true);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(fetchPage).toHaveBeenCalledTimes(3);
  });

  it('keeps reading while the sentinel stays in view when empty pages resolve at once', async () => {
    const fetchPage = pagesOf([[], [], [], [], ['last']]);
    const { result } = renderHook(() =>
      useInfiniteList({ fetchPage, queryKey: 'infinite-empty-pages' })
    );
    await waitFor(() => {
      expect(result.current.items).toEqual([]);
    });
    act(() => {
      result.current.sentinelRef(document.createElement('div'));
    });
    act(() => {
      liveObserver().fire(true);
    });
    await waitFor(() => {
      expect(result.current.items).toEqual(['last']);
    });
    expect(fetchPage.mock.calls.map((call) => call[0])).toEqual([
      undefined,
      'c1',
      'c2',
      'c3',
      'c4',
    ]);
    expect(result.current.hasMore).toBe(false);
  });

  it('stops reading when the sentinel leaves view', async () => {
    const fetchPage = pagesOf([['a'], ['b'], ['c']]);
    const { result } = renderHook(() =>
      useInfiniteList({ fetchPage, queryKey: 'infinite-leave' })
    );
    await waitFor(() => {
      expect(result.current.items).toEqual(['a']);
    });
    act(() => {
      result.current.sentinelRef(document.createElement('div'));
    });
    act(() => {
      liveObserver().fire(false);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  it('ignores intersections while a page is in flight', async () => {
    const second = deferred<PagedResponse<string>>();
    const fetchPage = vi.fn(
      (cursor: string | undefined): Promise<PagedResponse<string>> =>
        cursor === undefined
          ? Promise.resolve(page(['a'], 'c1'))
          : second.promise
    );
    const { result } = renderHook(() =>
      useInfiniteList({ fetchPage, queryKey: 'infinite-dedupe' })
    );
    await waitFor(() => {
      expect(result.current.items).toEqual(['a']);
    });
    act(() => {
      result.current.sentinelRef(document.createElement('div'));
    });
    const observer = liveObserver();
    act(() => {
      observer.fire(true);
    });
    expect(result.current.isFetchingNext).toBe(true);
    act(() => {
      observer.fire(false);
      observer.fire(true);
      observer.fire(true);
      result.current.onRangeChange(0);
      result.current.fetchNext();
    });
    expect(fetchPage).toHaveBeenCalledTimes(2);

    await act(async () => {
      second.resolve(page(['b'], null));
      await second.promise;
    });
    expect(result.current.items).toEqual(['a', 'b']);
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it('aborts the page in flight on unmount', async () => {
    const signals: AbortSignal[] = [];
    const fetchPage = vi.fn(
      (
        cursor: string | undefined,
        { signal }: PageFetchContext
      ): Promise<PagedResponse<string>> => {
        signals.push(signal);
        return cursor === undefined
          ? Promise.resolve(page(['a'], 'c1'))
          : new Promise<PagedResponse<string>>(() => undefined);
      }
    );
    const { result, unmount } = renderHook(() =>
      useInfiniteList({ fetchPage, queryKey: 'infinite-unmount' })
    );
    await waitFor(() => {
      expect(result.current.items).toEqual(['a']);
    });
    act(() => {
      result.current.fetchNext();
    });
    expect(signals).toHaveLength(2);
    expect(signals[1]?.aborted).toBe(false);
    unmount();
    expect(signals[1]?.aborted).toBe(true);
  });

  it('aborts the page in flight and drops the total when the key changes', async () => {
    const signals: AbortSignal[] = [];
    const fetchPage = vi.fn(
      (
        cursor: string | undefined,
        { signal }: PageFetchContext
      ): Promise<PagedResponse<string>> => {
        signals.push(signal);
        return cursor === undefined
          ? Promise.resolve(page(['a'], 'c1', signals.length === 1 ? 9 : null))
          : new Promise<PagedResponse<string>>(() => undefined);
      }
    );
    const { result, rerender } = renderHook(
      ({ team }: { team: string }) =>
        useInfiniteList({ fetchPage, queryKey: ['infinite-key', team] }),
      { initialProps: { team: 'one' } }
    );
    await waitFor(() => {
      expect(result.current.total).toBe(9);
    });
    act(() => {
      result.current.fetchNext();
    });
    rerender({ team: 'two' });
    expect(signals[1]?.aborted).toBe(true);
    expect(result.current.total).toBeNull();
    await waitFor(() => {
      expect(result.current.items).toEqual(['a']);
    });
    expect(result.current.total).toBeNull();
  });

  it('stops auto-loading after an error until retry is called', async () => {
    let failNext = true;
    const fetchPage = vi.fn(
      (cursor: string | undefined): Promise<PagedResponse<string>> => {
        if (cursor === undefined) {
          return Promise.resolve(page(['a'], 'c1'));
        }
        if (failNext) {
          failNext = false;
          return Promise.reject(new Error('boom'));
        }
        return Promise.resolve(page(['b'], null));
      }
    );
    const { result } = renderHook(() =>
      useInfiniteList({ fetchPage, queryKey: 'infinite-error' })
    );
    await waitFor(() => {
      expect(result.current.items).toEqual(['a']);
    });
    act(() => {
      result.current.sentinelRef(document.createElement('div'));
    });
    const observer = liveObserver();
    act(() => {
      observer.fire(true);
    });
    await waitFor(() => {
      expect(result.current.error).toBeInstanceOf(Error);
    });
    act(() => {
      observer.fire(false);
      observer.fire(true);
      result.current.onRangeChange(0);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(result.current.items).toEqual(['a']);

    act(() => {
      result.current.retry();
    });
    await waitFor(() => {
      expect(result.current.items).toEqual(['a', 'b']);
    });
    expect(result.current.error).toBeNull();
    expect(fetchPage).toHaveBeenCalledTimes(3);
  });

  it('retries a failed page one by reading it again', async () => {
    let attempts = 0;
    const fetchPage = vi.fn((): Promise<PagedResponse<string>> => {
      attempts += 1;
      return attempts === 1
        ? Promise.reject(new Error('down'))
        : Promise.resolve(page(['a'], null, 1));
    });
    const { result } = renderHook(() =>
      useInfiniteList({ fetchPage, queryKey: 'infinite-first-error' })
    );
    await waitFor(() => {
      expect(result.current.error).toBeInstanceOf(Error);
    });
    expect(result.current.items).toBeNull();
    act(() => {
      result.current.retry();
    });
    await waitFor(() => {
      expect(result.current.items).toEqual(['a']);
    });
    expect(result.current.total).toBe(1);
  });

  it('reads the next page when a virtualiser range nears the end', async () => {
    const rows = Array.from({ length: 20 }, (_, index) => `r${index}`);
    const fetchPage = pagesOf([rows, ['tail']]);
    const { result } = renderHook(() =>
      useInfiniteList({
        fetchPage,
        queryKey: 'infinite-range',
        rangeThreshold: 5,
      })
    );
    await waitFor(() => {
      expect(result.current.loadedCount).toBe(20);
    });
    act(() => {
      result.current.onRangeChange(13);
    });
    expect(fetchPage).toHaveBeenCalledTimes(1);
    act(() => {
      result.current.onRangeChange(14);
      result.current.onRangeChange(15);
    });
    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(fetchPage.mock.calls[1]?.[0]).toBe('c1');
    await waitFor(() => {
      expect(result.current.loadedCount).toBe(21);
    });
    act(() => {
      result.current.onRangeChange(20);
    });
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it('keeps page one total when later pages report null', async () => {
    const fetchPage = vi.fn(
      (cursor: string | undefined): Promise<PagedResponse<string>> =>
        Promise.resolve(
          cursor === undefined
            ? {
                items: ['a'],
                next_cursor: 'c1',
                total: 1000,
                total_is_lower_bound: true,
              }
            : page(['b'], null, null)
        )
    );
    const { result } = renderHook(() =>
      useInfiniteList({ fetchPage, queryKey: 'infinite-total' })
    );
    await waitFor(() => {
      expect(result.current.total).toBe(1000);
    });
    expect(result.current.totalIsLowerBound).toBe(true);
    act(() => {
      result.current.fetchNext();
    });
    await waitFor(() => {
      expect(result.current.items).toEqual(['a', 'b']);
    });
    expect(result.current.total).toBe(1000);
    expect(result.current.totalIsLowerBound).toBe(true);
  });

  it('disconnects the observer when the sentinel unmounts', async () => {
    const fetchPage = pagesOf([['a'], ['b']]);
    const { result } = renderHook(() =>
      useInfiniteList({ fetchPage, queryKey: 'infinite-detach' })
    );
    await waitFor(() => {
      expect(result.current.items).toEqual(['a']);
    });
    act(() => {
      result.current.sentinelRef(document.createElement('div'));
    });
    const observer = liveObserver();
    act(() => {
      result.current.sentinelRef(null);
    });
    expect(observer.disconnected).toBe(true);
  });

  it('reads every page once the sentinel is set when IntersectionObserver is missing', async () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    const fetchPage = pagesOf([['a'], ['b'], ['c']]);
    const { result } = renderHook(() =>
      useInfiniteList({ fetchPage, queryKey: 'infinite-no-observer' })
    );
    await waitFor(() => {
      expect(result.current.items).toEqual(['a']);
    });
    expect(fetchPage).toHaveBeenCalledTimes(1);
    act(() => {
      result.current.sentinelRef(document.createElement('div'));
    });
    await waitFor(() => {
      expect(result.current.items).toEqual(['a', 'b', 'c']);
    });
    expect(result.current.hasMore).toBe(false);
    expect(fetchPage).toHaveBeenCalledTimes(3);
  });

  it('drops the rows on unmount when cacheTimeMs is 0', async () => {
    const fetchPage = vi
      .fn<() => Promise<PagedResponse<string>>>()
      .mockResolvedValueOnce(page(['a'], null))
      .mockResolvedValueOnce(page(['b', 'a'], null));
    const options: InfiniteListOptions<string> = {
      fetchPage,
      queryKey: 'infinite-cache-time',
      cacheTimeMs: 0,
    };
    const first = renderHook(() => useInfiniteList(options));
    await waitFor(() => {
      expect(first.result.current.items).toEqual(['a']);
    });
    first.unmount();
    await new Promise((resolve) => setTimeout(resolve, 5));

    const second = renderHook(() => useInfiniteList(options));
    expect(second.result.current.items).toBeNull();
    await waitFor(() => {
      expect(second.result.current.items).toEqual(['b', 'a']);
    });
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it('keeps the total when it mounts from the cache', async () => {
    const fetchPage = vi.fn((): Promise<PagedResponse<string>> =>
      Promise.resolve({ ...page(['a'], 'c1', 40), total_is_lower_bound: true })
    );
    const options = {
      fetchPage,
      queryKey: 'infinite-cached-total',
      staleTimeMs: 60_000,
    };
    const first = renderHook(() => useInfiniteList(options));
    await waitFor(() => {
      expect(first.result.current.total).toBe(40);
    });
    first.unmount();

    const second = renderHook(() => useInfiniteList(options));
    expect(second.result.current.items).toEqual(['a']);
    expect(second.result.current.total).toBe(40);
    expect(second.result.current.totalIsLowerBound).toBe(true);
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  it('takes the total from a prefetched page one', async () => {
    await prefetchPagedList({
      queryKey: 'infinite-prefetched-total',
      fetchPage: () =>
        Promise.resolve({ items: ['a'], nextCursor: 'c1', total: 12 }),
    });
    const fetchPage = pagesOf([['a'], ['b']], 12);
    const { result } = renderHook(() =>
      useInfiniteList({
        fetchPage,
        queryKey: 'infinite-prefetched-total',
        staleTimeMs: 60_000,
      })
    );
    expect(result.current.items).toEqual(['a']);
    expect(result.current.total).toBe(12);
    expect(fetchPage).not.toHaveBeenCalled();
  });

  it('caches a total a tick changed while the rows stayed the same', async () => {
    let total = 5;
    const fetchPage = vi.fn((): Promise<PagedResponse<string>> =>
      Promise.resolve(page(['a'], 'c1', total))
    );
    const queryKey = 'infinite-ticked-total';
    const first = renderHook(() =>
      useInfiniteList({
        fetchPage,
        queryKey,
        refetchInterval: 20,
        getKey: (item: string) => item,
      })
    );
    await waitFor(() => {
      expect(first.result.current.total).toBe(5);
    });
    total = 6;
    await waitFor(() => {
      expect(first.result.current.total).toBe(6);
    });
    first.unmount();

    const second = renderHook(() =>
      useInfiniteList({ fetchPage, queryKey, staleTimeMs: 60_000 })
    );
    expect(second.result.current.total).toBe(6);
  });

  it.each([
    { name: 'a complete list', nextCursor: null },
    { name: 'a list with more pages', nextCursor: 'c1' },
  ])(
    'retries a failed revalidation of $name and keeps its rows meanwhile',
    async ({ nextCursor }) => {
      const queryKey = ['infinite-revalidate', nextCursor];
      const failure = new Error('offline');
      const fetchPage = vi
        .fn<(cursor: string | undefined) => Promise<PagedResponse<string>>>()
        .mockResolvedValueOnce(page(['old'], nextCursor, 1))
        .mockRejectedValueOnce(failure)
        .mockResolvedValueOnce(page(['new'], nextCursor, 2));
      const options = { fetchPage, queryKey, staleTimeMs: 0 };
      const first = renderHook(() => useInfiniteList(options));
      await waitFor(() => {
        expect(first.result.current.items).toEqual(['old']);
      });
      first.unmount();

      const { result } = renderHook(() => useInfiniteList(options));
      await waitFor(() => {
        expect(result.current.error).toBe(failure);
      });
      act(() => {
        result.current.retry();
      });
      expect(result.current.items).toEqual(['old']);
      await waitFor(() => {
        expect(result.current.items).toEqual(['new']);
      });
      expect(result.current.error).toBeNull();
      expect(result.current.total).toBe(2);
      expect(fetchPage.mock.calls.map((call) => call[0])).toEqual([
        undefined,
        undefined,
        undefined,
      ]);
    }
  );

  it('takes the cache and auth options usePagedList takes', () => {
    expectTypeOf<
      Pick<InfiniteListOptions<string>, 'staleTimeMs' | 'cacheTimeMs' | 'auth'>
    >().toEqualTypeOf<
      Pick<PagedListOptions<string>, 'staleTimeMs' | 'cacheTimeMs' | 'auth'>
    >();
  });

  it('requires getKey whenever refetchInterval is set', () => {
    const fetchPage = pagesOf([['a']]);
    expectTypeOf({
      fetchPage,
      queryKey: 'k',
      refetchInterval: 1000,
      getKey: (item: string) => item,
    }).toExtend<InfiniteListOptions<string>>();
    expectTypeOf({
      fetchPage,
      queryKey: 'k',
      refetchInterval: 1000,
    }).not.toExtend<InfiniteListOptions<string>>();
    expectTypeOf({ fetchPage, queryKey: 'k' }).toExtend<
      InfiniteListOptions<string>
    >();
  });
});
