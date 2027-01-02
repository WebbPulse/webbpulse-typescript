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

import {
  clearPolledQueryCache,
  getPolledQueryData,
  invalidateQueries,
  isPolledQueryStale,
  prefetchPagedList,
  retainPolledQuery,
  setPolledQueryData,
  useAllPages,
  usePagedList,
  type AllPagesOptions,
  type CursorPage,
  type PageFetchContext,
  type PagedListOptions,
  type PagedListSnapshot,
  type PageFetcher,
} from './react.js';

/**
 * Builds a fetcher over fixed pages keyed by cursor, page one under undefined.
 *
 * @param pages - The pages, in order. Each links to the next by `c<index>`.
 * @returns A spy that resolves the page for the cursor it is given.
 */
function pagesOf(pages: readonly (readonly string[])[]) {
  return vi.fn(
    (
      cursor: string | undefined,
      _context: PageFetchContext
    ): Promise<CursorPage<string>> => {
      const index = cursor === undefined ? 0 : Number(cursor.slice(1));
      const items = pages[index] ?? [];
      const nextCursor = index + 1 < pages.length ? `c${index + 1}` : null;
      return Promise.resolve({ items, nextCursor });
    }
  );
}

afterEach(() => {
  clearPolledQueryCache();
});

describe('usePagedList', () => {
  it('draws page one after exactly one request', async () => {
    const fetchPage = pagesOf([['a', 'b'], ['c'], ['d']]);
    const { result } = renderHook(() =>
      usePagedList({ fetchPage, queryKey: ['letters'] })
    );

    expect(result.current.items).toBeNull();
    expect(result.current.isLoading).toBe(true);

    await waitFor(() => {
      expect(result.current.items).toEqual(['a', 'b']);
    });
    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(fetchPage.mock.calls[0]?.[0]).toBeUndefined();
    expect(result.current.hasMore).toBe(true);
    expect(result.current.isLoading).toBe(false);
    expect(result.current.pageCount).toBe(1);
  });

  it('never requests page two until fetchNext is called', async () => {
    const fetchPage = pagesOf([['a'], ['b']]);
    const { result } = renderHook(() =>
      usePagedList({ fetchPage, queryKey: 'letters-idle' })
    );
    await waitFor(() => {
      expect(result.current.items).toEqual(['a']);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  it('appends the next page with the previous cursor on fetchNext', async () => {
    const fetchPage = pagesOf([['a', 'b'], ['c'], ['d']]);
    const { result } = renderHook(() =>
      usePagedList({ fetchPage, queryKey: ['letters', 'next'] })
    );
    await waitFor(() => {
      expect(result.current.items).toEqual(['a', 'b']);
    });

    act(() => {
      result.current.fetchNext();
    });
    expect(result.current.isFetchingNext).toBe(true);
    await waitFor(() => {
      expect(result.current.items).toEqual(['a', 'b', 'c']);
    });
    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(fetchPage.mock.calls[1]?.[0]).toBe('c1');
    expect(result.current.hasMore).toBe(true);
  });

  it('ignores a second fetchNext while one is in flight', async () => {
    const fetchPage = pagesOf([['a'], ['b'], ['c']]);
    const { result } = renderHook(() =>
      usePagedList({ fetchPage, queryKey: 'letters-double' })
    );
    await waitFor(() => {
      expect(result.current.items).toEqual(['a']);
    });
    act(() => {
      result.current.fetchNext();
      result.current.fetchNext();
    });
    await waitFor(() => {
      expect(result.current.items).toEqual(['a', 'b']);
    });
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it('reports hasMore false once the cursor runs out', async () => {
    const fetchPage = pagesOf([['a'], ['b']]);
    const { result } = renderHook(() =>
      usePagedList({ fetchPage, queryKey: 'letters-end' })
    );
    await waitFor(() => {
      expect(result.current.hasMore).toBe(true);
    });
    act(() => {
      result.current.fetchNext();
    });
    await waitFor(() => {
      expect(result.current.items).toEqual(['a', 'b']);
    });
    expect(result.current.hasMore).toBe(false);

    act(() => {
      result.current.fetchNext();
    });
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it('ends the list when a page repeats the cursor it was read with', async () => {
    const fetchPage = vi.fn(
      (cursor: string | undefined): Promise<CursorPage<string>> =>
        Promise.resolve({
          items: [cursor ?? 'first'],
          nextCursor: 'same',
        })
    );
    const { result } = renderHook(() =>
      usePagedList({ fetchPage, queryKey: 'letters-repeat' })
    );
    await waitFor(() => {
      expect(result.current.hasMore).toBe(true);
    });
    act(() => {
      result.current.fetchNext();
    });
    await waitFor(() => {
      expect(result.current.items).toEqual(['first', 'same']);
    });
    expect(result.current.hasMore).toBe(false);
  });

  it('keeps the rows and hasMore when a later page fails, so it can retry', async () => {
    const failure = new Error('boom');
    const fetchPage = vi
      .fn<
        (
          cursor: string | undefined,
          context: PageFetchContext
        ) => Promise<CursorPage<string>>
      >()
      .mockResolvedValueOnce({ items: ['a'], nextCursor: 'c1' })
      .mockRejectedValueOnce(failure)
      .mockResolvedValueOnce({ items: ['b'], nextCursor: null });
    const { result } = renderHook(() =>
      usePagedList({ fetchPage, queryKey: 'letters-fail' })
    );
    await waitFor(() => {
      expect(result.current.items).toEqual(['a']);
    });
    act(() => {
      result.current.fetchNext();
    });
    await waitFor(() => {
      expect(result.current.error).toBe(failure);
    });
    expect(result.current.items).toEqual(['a']);
    expect(result.current.hasMore).toBe(true);

    act(() => {
      result.current.fetchNext();
    });
    await waitFor(() => {
      expect(result.current.items).toEqual(['a', 'b']);
    });
    expect(result.current.error).toBeNull();
    expect(fetchPage.mock.calls[2]?.[0]).toBe('c1');
  });

  it('starts again from page one when the key changes', async () => {
    const fetchPage = pagesOf([['a'], ['b']]);
    const { result, rerender } = renderHook(
      ({ team }: { team: string }) =>
        usePagedList({ fetchPage, queryKey: ['letters', team] }),
      { initialProps: { team: 'one' } }
    );
    await waitFor(() => {
      expect(result.current.items).toEqual(['a']);
    });
    act(() => {
      result.current.fetchNext();
    });
    await waitFor(() => {
      expect(result.current.items).toEqual(['a', 'b']);
    });

    rerender({ team: 'two' });
    expect(result.current.items).toBeNull();
    await waitFor(() => {
      expect(result.current.items).toEqual(['a']);
    });
    expect(fetchPage.mock.calls[2]?.[0]).toBeUndefined();
  });

  it('reloads from page one when its key is invalidated', async () => {
    const fetchPage = pagesOf([['a'], ['b']]);
    const { result } = renderHook(() =>
      usePagedList({ fetchPage, queryKey: ['letters', 'invalidate'] })
    );
    await waitFor(() => {
      expect(result.current.items).toEqual(['a']);
    });
    act(() => {
      result.current.fetchNext();
    });
    await waitFor(() => {
      expect(result.current.pageCount).toBe(2);
    });

    act(() => {
      invalidateQueries(['letters', 'invalidate']);
    });
    await waitFor(() => {
      expect(fetchPage).toHaveBeenCalledTimes(3);
    });
    await waitFor(() => {
      expect(result.current.items).toEqual(['a']);
    });
    expect(fetchPage.mock.calls[2]?.[0]).toBeUndefined();
    expect(result.current.pageCount).toBe(1);
  });

  it('reads nothing while disabled', () => {
    const fetchPage = pagesOf([['a']]);
    const { result } = renderHook(() =>
      usePagedList({ fetchPage, queryKey: 'letters-off', enabled: false })
    );
    expect(result.current.items).toBeNull();
    expect(result.current.isLoading).toBe(false);
    expect(fetchPage).not.toHaveBeenCalled();
  });
});

describe('useAllPages', () => {
  it('drains every page and returns the rows only at the end', async () => {
    const fetchPage = pagesOf([['a', 'b'], ['c'], ['d']]);
    const { result } = renderHook(() =>
      useAllPages({ reason: 'export', fetchPage, queryKey: 'letters-all' })
    );
    expect(result.current.items).toBeNull();
    expect(result.current.isLoading).toBe(true);

    await waitFor(() => {
      expect(result.current.items).toEqual(['a', 'b', 'c', 'd']);
    });
    expect(result.current.isLoading).toBe(false);
    expect(result.current.pageCount).toBe(3);
    expect(result.current.reason).toBe('export');
    expect(fetchPage.mock.calls.map(([cursor]) => cursor)).toEqual([
      undefined,
      'c1',
      'c2',
    ]);
  });

  it('stops and reports the failure when a page fails', async () => {
    const failure = new Error('boom');
    const fetchPage = vi
      .fn<
        (
          cursor: string | undefined,
          context: PageFetchContext
        ) => Promise<CursorPage<string>>
      >()
      .mockResolvedValueOnce({ items: ['a'], nextCursor: 'c1' })
      .mockRejectedValue(failure);
    const { result } = renderHook(() =>
      useAllPages({
        reason: 'bulk-edit',
        fetchPage,
        queryKey: 'letters-all-fail',
      })
    );
    await waitFor(() => {
      expect(result.current.error).toBe(failure);
    });
    expect(result.current.items).toBeNull();
    expect(result.current.isLoading).toBe(false);
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it('requires a reason from the closed set at type level', () => {
    const fetchPage = pagesOf([['a']]);
    // @ts-expect-error reason is required
    const missing: AllPagesOptions<string> = { fetchPage, queryKey: 'k' };
    const arbitrary: AllPagesOptions<string> = {
      // @ts-expect-error reason must be a FullFetchReason
      reason: 'because',
      fetchPage,
      queryKey: 'k',
    };
    expect(missing).toBeDefined();
    expect(arbitrary).toBeDefined();
  });
});

interface Row {
  id: string;
  rev: number;
}

/**
 * Builds a row.
 *
 * @param id - The row's key.
 * @param rev - Its revision, so an update is visible.
 * @returns The row.
 */
function row(id: string, rev = 1): Row {
  return { id, rev };
}

/**
 * A fake backend whose pages can change between reads. Page one is `head`;
 * later pages are `tail[n - 1]` under cursor `c<n>`.
 */
interface Server {
  head: readonly Row[];
  tail: readonly (readonly Row[])[];
  failHead: boolean;
}

/**
 * Builds a fetcher over a mutable {@link Server}.
 *
 * @param server - The pages it serves, read at call time.
 * @returns A spy that resolves the page for the cursor it is given.
 */
function serverFetcher(server: Server) {
  return vi.fn(
    (
      cursor: string | undefined,
      _context: PageFetchContext
    ): Promise<CursorPage<Row>> => {
      const index = cursor === undefined ? 0 : Number(cursor.slice(1));
      if (index === 0 && server.failHead) {
        return Promise.reject(new Error('head down'));
      }
      const items = index === 0 ? server.head : (server.tail[index - 1] ?? []);
      const nextCursor = index < server.tail.length ? `c${index + 1}` : null;
      return Promise.resolve({ items, nextCursor });
    }
  );
}

/** Advances fake timers and flushes the microtasks each tick releases. */
async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/** Flushes pending microtasks without moving the faked clock. */
async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 20; i += 1) {
      await Promise.resolve();
    }
  });
}

/**
 * Sets `document.visibilityState` and fires the matching event.
 *
 * @param state - The visibility to report.
 */
function setVisibility(state: 'visible' | 'hidden'): void {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => state,
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

/**
 * Counts the reads of page one a fetcher spy has seen.
 *
 * @param fetchPage - The spy.
 * @returns How many calls had no cursor.
 */
function headReads(fetchPage: ReturnType<typeof serverFetcher>): number {
  return fetchPage.mock.calls.filter(([cursor]) => cursor === undefined).length;
}

describe('usePagedList refetchInterval', () => {
  const getKey = (item: Row): string => item.id;

  beforeEach(() => {
    vi.useFakeTimers();
    setVisibility('visible');
    clearPolledQueryCache();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('creates no timer and sends nothing more without refetchInterval', async () => {
    const server: Server = { head: [row('a')], tail: [], failHead: false };
    const fetchPage = serverFetcher(server);
    const { result } = renderHook(() =>
      usePagedList({ fetchPage, queryKey: 'rows-static', getKey })
    );
    await settle();
    expect(result.current.items).toEqual([row('a')]);
    expect(vi.getTimerCount()).toBe(0);

    await advance(120_000);
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  it('puts rows with a new key on top in page-one order', async () => {
    const server: Server = {
      head: [row('c'), row('d')],
      tail: [],
      failHead: false,
    };
    const fetchPage = serverFetcher(server);
    const { result } = renderHook(() =>
      usePagedList({
        fetchPage,
        queryKey: 'rows-new',
        refetchInterval: 1000,
        getKey,
      })
    );
    await settle();
    expect(result.current.items).toEqual([row('c'), row('d')]);
    expect(fetchPage).toHaveBeenCalledTimes(1);

    server.head = [row('a'), row('b'), row('c'), row('d')];
    await advance(1000);
    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(result.current.items).toEqual([
      row('a'),
      row('b'),
      row('c'),
      row('d'),
    ]);
  });

  it('replaces rows it already holds in place without duplicating them', async () => {
    const server: Server = {
      head: [row('a'), row('b'), row('c')],
      tail: [],
      failHead: false,
    };
    const fetchPage = serverFetcher(server);
    const { result } = renderHook(() =>
      usePagedList({
        fetchPage,
        queryKey: 'rows-update',
        refetchInterval: 1000,
        getKey,
      })
    );
    await settle();
    const untouched = result.current.items?.[2];

    server.head = [row('b', 2), row('a', 2), ...server.head.slice(2)];
    await advance(1000);
    expect(result.current.items).toEqual([row('a', 2), row('b', 2), row('c')]);
    expect(result.current.items?.[2]).toBe(untouched);
  });

  it('keeps later pages, the cursor and hasMore, and fetchNext reads on', async () => {
    const server: Server = {
      head: [row('b'), row('c')],
      tail: [[row('d')], [row('e')]],
      failHead: false,
    };
    const fetchPage = serverFetcher(server);
    const { result } = renderHook(() =>
      usePagedList({
        fetchPage,
        queryKey: 'rows-cursor',
        refetchInterval: 1000,
        getKey,
      })
    );
    await settle();
    act(() => {
      result.current.fetchNext();
    });
    await settle();
    expect(result.current.items).toEqual([row('b'), row('c'), row('d')]);
    expect(result.current.pageCount).toBe(2);

    server.head = [row('a'), row('b', 2)];
    await advance(1000);
    expect(result.current.items).toEqual([
      row('a'),
      row('b', 2),
      row('c'),
      row('d'),
    ]);
    expect(result.current.hasMore).toBe(true);
    expect(result.current.pageCount).toBe(2);
    expect(headReads(fetchPage)).toBe(2);
    expect(fetchPage).toHaveBeenCalledTimes(3);

    act(() => {
      result.current.fetchNext();
    });
    await settle();
    expect(fetchPage.mock.calls.at(-1)?.[0]).toBe('c2');
    expect(result.current.items).toEqual([
      row('a'),
      row('b', 2),
      row('c'),
      row('d'),
      row('e'),
    ]);
    expect(result.current.hasMore).toBe(false);
  });

  it('starts again from page one when a tick shares no row with the rows held', async () => {
    const server: Server = {
      head: [row('e'), row('f')],
      tail: [[row('g')]],
      failHead: false,
    };
    const { result } = renderHook(() =>
      usePagedList({
        fetchPage: serverFetcher(server),
        queryKey: 'rows-gap',
        refetchInterval: 1000,
        getKey,
      })
    );
    await settle();
    act(() => {
      result.current.fetchNext();
    });
    await settle();
    expect(result.current.items).toEqual([row('e'), row('f'), row('g')]);
    expect(result.current.hasMore).toBe(false);

    server.head = [row('a'), row('b')];
    server.tail = [[row('c'), row('d')], [row('e'), row('f')], [row('g')]];
    await advance(1000);
    expect(result.current.items).toEqual([row('a'), row('b')]);
    expect(result.current.hasMore).toBe(true);
    expect(result.current.pageCount).toBe(1);

    for (let page = 0; page < 3; page += 1) {
      act(() => {
        result.current.fetchNext();
      });
      await settle();
    }
    expect(result.current.items?.map(getKey).join('')).toBe('abcdefg');
    expect(result.current.hasMore).toBe(false);
  });

  it('throws away a page in flight when a tick starts the list again', async () => {
    let head: CursorPage<Row> = { items: [row('c')], nextCursor: 'old' };
    let landOld: (page: CursorPage<Row>) => void = () => undefined;
    const signals: AbortSignal[] = [];
    const fetchPage = (
      cursor: string | undefined,
      { signal }: PageFetchContext
    ): Promise<CursorPage<Row>> => {
      if (cursor === undefined) {
        return Promise.resolve(head);
      }
      if (cursor === 'old') {
        signals.push(signal);
        return new Promise((resolve) => {
          landOld = resolve;
        });
      }
      return Promise.resolve({ items: [row('b')], nextCursor: null });
    };
    const { result } = renderHook(() =>
      usePagedList({
        fetchPage,
        queryKey: 'rows-gap-in-flight',
        refetchInterval: 1000,
        getKey,
      })
    );
    await settle();
    act(() => {
      result.current.fetchNext();
    });
    await settle();
    expect(result.current.isFetchingNext).toBe(true);

    head = { items: [row('a')], nextCursor: 'new' };
    await advance(1000);
    expect(signals[0]?.aborted).toBe(true);
    expect(result.current.isFetchingNext).toBe(false);
    landOld({ items: [row('d')], nextCursor: null });
    await settle();
    expect(result.current.items).toEqual([row('a')]);
    expect(result.current.hasMore).toBe(true);

    act(() => {
      result.current.fetchNext();
    });
    await settle();
    expect(result.current.items).toEqual([row('a'), row('b')]);
    expect(result.current.hasMore).toBe(false);
  });

  it('finishes a reload that starts as a tick finds a gap', async () => {
    let landTick: (page: CursorPage<Row>) => void = () => undefined;
    let landReload: (page: CursorPage<Row>) => void = () => undefined;
    const signals: AbortSignal[] = [];
    const fetchPage = (
      _cursor: string | undefined,
      { signal }: PageFetchContext
    ): Promise<CursorPage<Row>> => {
      signals.push(signal);
      if (signals.length === 1) {
        return Promise.resolve({ items: [row('c')], nextCursor: null });
      }
      return new Promise((resolve) => {
        if (signals.length === 2) {
          landTick = resolve;
        } else {
          landReload = resolve;
        }
      });
    };
    const { result } = renderHook(() =>
      usePagedList({
        fetchPage,
        queryKey: 'rows-gap-reload',
        refetchInterval: 1000,
        getKey,
      })
    );
    await settle();
    await advance(1000);
    expect(signals).toHaveLength(2);

    await act(async () => {
      landTick({ items: [row('b')], nextCursor: null });
      invalidateQueries('rows-gap-reload');
      await vi.advanceTimersByTimeAsync(0);
    });
    await settle();
    expect(signals).toHaveLength(3);
    expect(signals[2]?.aborted).toBe(false);
    landReload({ items: [row('a')], nextCursor: null });
    await settle();
    expect(result.current.items).toEqual([row('a')]);
    expect(result.current.isLoading).toBe(false);
  });

  it('has more when an empty list gains more than a page between ticks', async () => {
    const server: Server = { head: [], tail: [], failHead: false };
    const { result } = renderHook(() =>
      usePagedList({
        fetchPage: serverFetcher(server),
        queryKey: 'rows-gap-empty',
        refetchInterval: 1000,
        getKey,
      })
    );
    await settle();
    expect(result.current.items).toEqual([]);
    expect(result.current.hasMore).toBe(false);

    server.head = [row('a')];
    server.tail = [[row('b')]];
    await advance(1000);
    expect(result.current.items).toEqual([row('a')]);
    expect(result.current.hasMore).toBe(true);
  });

  it('pauses while the document is hidden and resumes when it is visible', async () => {
    const server: Server = { head: [row('b')], tail: [], failHead: false };
    const fetchPage = serverFetcher(server);
    const { result } = renderHook(() =>
      usePagedList({
        fetchPage,
        queryKey: 'rows-hidden',
        refetchInterval: 1000,
        getKey,
      })
    );
    await settle();

    setVisibility('hidden');
    server.head = [row('a'), row('b')];
    await advance(5000);
    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(result.current.items).toEqual([row('b')]);

    act(() => {
      setVisibility('visible');
    });
    await settle();
    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(result.current.items).toEqual([row('a'), row('b')]);
  });

  it('keeps the list as it was when a tick fails', async () => {
    const server: Server = {
      head: [row('a'), row('b')],
      tail: [[row('c')]],
      failHead: false,
    };
    const fetchPage = serverFetcher(server);
    const { result } = renderHook(() =>
      usePagedList({
        fetchPage,
        queryKey: 'rows-fail',
        refetchInterval: 1000,
        getKey,
      })
    );
    await settle();
    const before = result.current.items;

    server.failHead = true;
    await advance(1000);
    expect(headReads(fetchPage)).toBe(2);
    expect(result.current.items).toBe(before);
    expect(result.current.hasMore).toBe(true);
    expect(result.current.error).toBeNull();
  });

  it('aborts a tick in flight on unmount', async () => {
    const server: Server = { head: [row('a')], tail: [], failHead: false };
    const signals: AbortSignal[] = [];
    let ticking = false;
    const fetchPage = vi.fn(
      (
        cursor: string | undefined,
        { signal }: PageFetchContext
      ): Promise<CursorPage<Row>> => {
        signals.push(signal);
        if (ticking) {
          return new Promise<CursorPage<Row>>(() => undefined);
        }
        return Promise.resolve({ items: server.head, nextCursor: cursor });
      }
    );
    const { unmount } = renderHook(() =>
      usePagedList({
        fetchPage,
        queryKey: 'rows-abort',
        refetchInterval: 1000,
        getKey,
      })
    );
    await settle();
    ticking = true;
    await advance(1000);
    expect(signals).toHaveLength(2);
    expect(signals[1]?.aborted).toBe(false);

    unmount();
    expect(signals[1]?.aborted).toBe(true);
  });

  it('drops a row page one no longer lists, but keeps rows pushed past it', async () => {
    const server: Server = {
      head: [row('a'), row('b'), row('c')],
      tail: [[row('d')]],
      failHead: false,
    };
    const fetchPage = serverFetcher(server);
    const { result } = renderHook(() =>
      usePagedList({
        fetchPage,
        queryKey: 'rows-prune',
        refetchInterval: 1000,
        getKey,
      })
    );
    await settle();
    act(() => {
      result.current.fetchNext();
    });
    await settle();
    expect(result.current.items).toEqual([
      row('a'),
      row('b'),
      row('c'),
      row('d'),
    ]);

    server.head = [row('x'), row('a'), row('c')];
    await advance(1000);
    expect(result.current.items).toEqual([
      row('x'),
      row('a'),
      row('c'),
      row('d'),
    ]);

    server.head = [row('y'), row('x'), row('a')];
    await advance(1000);
    expect(result.current.items).toEqual([
      row('y'),
      row('x'),
      row('a'),
      row('c'),
      row('d'),
    ]);
    expect(result.current.hasMore).toBe(false);
  });

  it('drops a deleted row anywhere when page one is the whole list', async () => {
    const server: Server = {
      head: [row('a'), row('b'), row('c')],
      tail: [],
      failHead: false,
    };
    const fetchPage = serverFetcher(server);
    const { result } = renderHook(() =>
      usePagedList({
        fetchPage,
        queryKey: 'rows-prune-whole',
        refetchInterval: 1000,
        getKey,
      })
    );
    await settle();

    server.head = [row('a')];
    await advance(1000);
    expect(result.current.items).toEqual([row('a')]);
  });

  it('keeps rows pushed off page one within reach when it shares none with the rows held', async () => {
    const server: Server = {
      head: [row('a'), row('b')],
      tail: [[row('c')]],
      failHead: false,
    };
    const fetchPage = serverFetcher(server);
    const { result } = renderHook(() =>
      usePagedList({
        fetchPage,
        queryKey: 'rows-prune-disjoint',
        refetchInterval: 1000,
        getKey,
      })
    );
    await settle();

    server.head = [row('x'), row('y')];
    server.tail = [[row('a'), row('b')], [row('c')]];
    await advance(1000);
    expect(result.current.hasMore).toBe(true);
    act(() => {
      result.current.fetchNext();
    });
    await settle();
    expect(result.current.items).toEqual([
      row('x'),
      row('y'),
      row('a'),
      row('b'),
    ]);
  });

  it('reads page one at once when remounted on a key invalidated while unmounted', async () => {
    const server: Server = { head: [row('a')], tail: [], failHead: false };
    const fetchPage = serverFetcher(server);
    const options: PagedListOptions<Row> = {
      fetchPage,
      queryKey: ['rows-remount', 'invalidated'],
      refetchInterval: 30_000,
      getKey,
    };
    const first = renderHook(() => usePagedList(options));
    await settle();
    expect(first.result.current.items).toEqual([row('a')]);
    first.unmount();

    server.head = [row('b'), row('a')];
    invalidateQueries([['rows-remount', 'invalidated']]);
    const second = renderHook(() => usePagedList(options));
    expect(second.result.current.items).toEqual([row('a')]);
    await settle();
    expect(headReads(fetchPage)).toBe(2);
    expect(second.result.current.items).toEqual([row('b'), row('a')]);
  });

  it('leaves a remount on a fresh key to its tick', async () => {
    const server: Server = { head: [row('a')], tail: [], failHead: false };
    const fetchPage = serverFetcher(server);
    const options: PagedListOptions<Row> = {
      fetchPage,
      queryKey: 'rows-remount-fresh',
      refetchInterval: 30_000,
      getKey,
    };
    const first = renderHook(() => usePagedList(options));
    await settle();
    first.unmount();

    server.head = [row('b'), row('a')];
    const second = renderHook(() => usePagedList(options));
    await settle();
    expect(headReads(fetchPage)).toBe(1);
    expect(second.result.current.items).toEqual([row('a')]);

    await advance(30_000);
    expect(headReads(fetchPage)).toBe(2);
    expect(second.result.current.items).toEqual([row('b'), row('a')]);
  });

  it('reads page one once when its key is invalidated while mounted', async () => {
    const server: Server = { head: [row('a')], tail: [], failHead: false };
    const fetchPage = serverFetcher(server);
    const { result } = renderHook(() =>
      usePagedList({
        fetchPage,
        queryKey: 'rows-invalidated-mounted',
        refetchInterval: 30_000,
        getKey,
      })
    );
    await settle();

    server.head = [row('b'), row('a')];
    act(() => {
      invalidateQueries('rows-invalidated-mounted');
    });
    await settle();
    expect(headReads(fetchPage)).toBe(2);
    expect(result.current.items).toEqual([row('b'), row('a')]);
  });

  it('reads page one at once when remounted after an unmount cut its reload short', async () => {
    const server: Server = { head: [row('a')], tail: [], failHead: false };
    const serve = serverFetcher(server);
    let calls = 0;
    const fetchPage = vi.fn(
      (
        cursor: string | undefined,
        context: PageFetchContext
      ): Promise<CursorPage<Row>> =>
        ++calls === 2
          ? new Promise((_resolve, reject) => {
              context.signal?.addEventListener('abort', () => {
                reject(new Error('aborted'));
              });
            })
          : serve(cursor, context)
    );
    const options: PagedListOptions<Row> = {
      fetchPage,
      queryKey: 'rows-reload-cut',
      refetchInterval: 30_000,
      getKey,
    };
    const first = renderHook(() => usePagedList(options));
    await settle();
    expect(first.result.current.items).toEqual([row('a')]);

    server.head = [row('b'), row('a')];
    act(() => {
      invalidateQueries('rows-reload-cut');
    });
    await settle();
    expect(fetchPage).toHaveBeenCalledTimes(2);
    first.unmount();

    const second = renderHook(() => usePagedList(options));
    expect(second.result.current.items).toEqual([row('a')]);
    await settle();
    expect(fetchPage).toHaveBeenCalledTimes(3);
    expect(second.result.current.items).toEqual([row('b'), row('a')]);
  });

  it('reads page one at once when remounted after its reload failed', async () => {
    const server: Server = { head: [row('a')], tail: [], failHead: false };
    const fetchPage = serverFetcher(server);
    const options: PagedListOptions<Row> = {
      fetchPage,
      queryKey: 'rows-reload-failed',
      refetchInterval: 30_000,
      getKey,
    };
    const first = renderHook(() => usePagedList(options));
    await settle();

    server.failHead = true;
    act(() => {
      invalidateQueries('rows-reload-failed');
    });
    await settle();
    expect(headReads(fetchPage)).toBe(2);
    expect(first.result.current.error).toBeInstanceOf(Error);
    first.unmount();

    server.failHead = false;
    server.head = [row('b'), row('a')];
    const second = renderHook(() => usePagedList(options));
    expect(second.result.current.items).toEqual([row('a')]);
    await settle();
    expect(headReads(fetchPage)).toBe(3);
    expect(second.result.current.items).toEqual([row('b'), row('a')]);
  });

  it('requires getKey with refetchInterval at type level', () => {
    const fetchPage = serverFetcher({ head: [], tail: [], failHead: false });
    // @ts-expect-error getKey is required with refetchInterval
    const missing: PagedListOptions<Row> = {
      fetchPage,
      queryKey: 'k',
      refetchInterval: 1000,
    };
    const polling: PagedListOptions<Row> = {
      fetchPage,
      queryKey: 'k',
      refetchInterval: 1000,
      getKey,
    };
    expect(missing).toBeDefined();
    expect(polling).toBeDefined();
  });
});

describe('useAllPages refetchInterval', () => {
  const getKey = (item: Row): string => item.id;

  beforeEach(() => {
    vi.useFakeTimers();
    setVisibility('visible');
    clearPolledQueryCache();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('updates a drained row from page one on a tick without re-draining', async () => {
    const server: Server = {
      head: [row('a'), row('b')],
      tail: [[row('c')]],
      failHead: false,
    };
    const fetchPage = serverFetcher(server);
    const { result } = renderHook(() =>
      useAllPages({
        reason: 'completeness-critical',
        fetchPage,
        queryKey: 'all-tick',
        refetchInterval: 1000,
        getKey,
      })
    );
    await settle();
    expect(result.current.items).toEqual([row('a'), row('b'), row('c')]);
    expect(fetchPage).toHaveBeenCalledTimes(2);

    server.head = [row('a', 2), row('b')];
    await advance(1000);
    expect(result.current.items).toEqual([row('a', 2), row('b'), row('c')]);
    expect(result.current.isLoading).toBe(false);
    expect(result.current.pageCount).toBe(2);
    expect(headReads(fetchPage)).toBe(2);
    expect(fetchPage).toHaveBeenCalledTimes(3);
  });

  it('reads page one at once when remounted on a key invalidated while unmounted', async () => {
    const server: Server = {
      head: [row('a')],
      tail: [[row('c')]],
      failHead: false,
    };
    const fetchPage = serverFetcher(server);
    const options: AllPagesOptions<Row> = {
      reason: 'completeness-critical',
      fetchPage,
      queryKey: 'all-remount-invalidated',
      refetchInterval: 30_000,
      getKey,
    };
    const first = renderHook(() => useAllPages(options));
    await settle();
    expect(first.result.current.items).toEqual([row('a'), row('c')]);
    first.unmount();

    server.head = [row('b'), row('a')];
    invalidateQueries('all-remount-invalidated');
    const second = renderHook(() => useAllPages(options));
    expect(second.result.current.items).toEqual([row('a'), row('c')]);
    await settle();
    expect(headReads(fetchPage)).toBe(2);
    expect(second.result.current.items).toEqual([row('b'), row('a'), row('c')]);
  });

  it('pauses while the document is hidden and resumes when it is visible', async () => {
    const server: Server = {
      head: [row('b')],
      tail: [[row('c')]],
      failHead: false,
    };
    const fetchPage = serverFetcher(server);
    const { result } = renderHook(() =>
      useAllPages({
        reason: 'completeness-critical',
        fetchPage,
        queryKey: 'all-hidden',
        refetchInterval: 1000,
        getKey,
      })
    );
    await settle();
    expect(fetchPage).toHaveBeenCalledTimes(2);

    setVisibility('hidden');
    server.head = [row('a'), row('b', 2)];
    await advance(5000);
    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(result.current.items).toEqual([row('b'), row('c')]);

    act(() => {
      setVisibility('visible');
    });
    await settle();
    expect(fetchPage).toHaveBeenCalledTimes(3);
    expect(result.current.items).toEqual([row('a'), row('b', 2), row('c')]);
  });

  it('drains again when a tick shares no row with the rows held', async () => {
    const server: Server = {
      head: [row('d')],
      tail: [[row('e')]],
      failHead: false,
    };
    const fetchPage = serverFetcher(server);
    const { result } = renderHook(() =>
      useAllPages({
        reason: 'export',
        fetchPage,
        queryKey: 'drain-gap',
        refetchInterval: 1000,
        getKey,
      })
    );
    await settle();
    expect(result.current.items).toEqual([row('d'), row('e')]);

    server.head = [row('a')];
    server.tail = [[row('b')], [row('c')], [row('d')], [row('e')]];
    await advance(1000);
    await settle();
    expect(result.current.items?.map(getKey).join('')).toBe('abcde');
    expect(result.current.isLoading).toBe(false);
  });

  it('drains again when a page lands together with a tick that finds a gap', async () => {
    let landTick: (page: CursorPage<Row>) => void = () => undefined;
    let landOld: (page: CursorPage<Row>) => void = () => undefined;
    let headReadCount = 0;
    const fetchPage = (
      cursor: string | undefined
    ): Promise<CursorPage<Row>> => {
      if (cursor === undefined) {
        headReadCount += 1;
        return headReadCount === 1
          ? Promise.resolve({ items: [row('c')], nextCursor: 'old' })
          : new Promise((resolve) => {
              landTick = resolve;
            });
      }
      if (cursor === 'old') {
        return new Promise((resolve) => {
          landOld = resolve;
        });
      }
      return Promise.resolve(
        cursor === 'old-2'
          ? { items: [row('e')], nextCursor: null }
          : {
              items: ['b', 'c', 'd', 'e'].map((id) => row(id)),
              nextCursor: null,
            }
      );
    };
    const { result } = renderHook(() =>
      useAllPages({
        reason: 'export',
        fetchPage,
        queryKey: 'drain-gap-together',
        refetchInterval: 1000,
        getKey,
      })
    );
    await settle();
    await advance(1000);
    expect(headReadCount).toBe(2);

    await act(async () => {
      landOld({ items: [row('d')], nextCursor: 'old-2' });
      landTick({ items: [row('a')], nextCursor: 'new' });
      await vi.advanceTimersByTimeAsync(0);
    });
    await settle();
    expect(result.current.items?.map(getKey).join('')).toBe('abcde');
    expect(result.current.isLoading).toBe(false);
  });

  it('requires getKey with refetchInterval at type level', () => {
    const fetchPage = serverFetcher({ head: [], tail: [], failHead: false });
    // @ts-expect-error getKey is required with refetchInterval
    const missing: AllPagesOptions<Row> = {
      reason: 'export',
      fetchPage,
      queryKey: 'k',
      refetchInterval: 1000,
    };
    const polling: AllPagesOptions<Row> = {
      reason: 'export',
      fetchPage,
      queryKey: 'k',
      refetchInterval: 1000,
      getKey,
    };
    expect(missing).toBeDefined();
    expect(polling).toBeDefined();
  });
});

/**
 * A generic helper that builds a page fetcher, shaped like the ones products
 * write around their API clients.
 *
 * @param read - Reads the rows of the single page.
 * @returns A fetcher that serves those rows as one page.
 */
function singlePageFetcher<T>(read: () => readonly T[]): PageFetcher<T> {
  return (_cursor, _context) =>
    Promise.resolve({ items: read(), nextCursor: null });
}

describe('row type inference with getKey', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setVisibility('visible');
    clearPolledQueryCache();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('infers the row from fetchPage without an explicit type argument', async () => {
    const server: Server = { head: [row('a')], tail: [], failHead: false };
    const fetchPage = serverFetcher(server);
    const fetchHelped = singlePageFetcher(() => server.head);
    const { result } = renderHook(() => ({
      polled: usePagedList({
        fetchPage,
        queryKey: 'infer-polled',
        refetchInterval: 1000,
        getKey: (item) => item.id,
      }),
      keyed: usePagedList({
        fetchPage: fetchHelped,
        queryKey: 'infer-keyed',
        getKey: (item) => item.id,
      }),
      inline: usePagedList({
        fetchPage: async (cursor, context) => {
          const page = await fetchPage(cursor, context);
          return { items: page.items, nextCursor: page.nextCursor };
        },
        queryKey: 'infer-inline',
        refetchInterval: 1000,
        getKey: (item) => item.id,
      }),
      annotated: usePagedList({
        fetchPage: singlePageFetcher(() => server.head),
        queryKey: 'infer-annotated',
        refetchInterval: 1000,
        getKey: (item: Row) => item.id,
      }),
      drained: useAllPages({
        reason: 'completeness-critical',
        fetchPage,
        queryKey: 'infer-drained',
        refetchInterval: 1000,
        getKey: (item) => item.id,
      }),
    }));
    await settle();

    const { polled, keyed, inline, annotated, drained } = result.current;
    expectTypeOf(polled.items).toEqualTypeOf<readonly Row[] | null>();
    expectTypeOf(keyed.items).toEqualTypeOf<readonly Row[] | null>();
    expectTypeOf(inline.items).toEqualTypeOf<readonly Row[] | null>();
    expectTypeOf(annotated.items).toEqualTypeOf<readonly Row[] | null>();
    expectTypeOf(drained.items).toEqualTypeOf<readonly Row[] | null>();
    for (const list of [polled, keyed, inline, annotated, drained]) {
      expect(list.items).toEqual([row('a')]);
    }
  });
});

describe('paged lists in the shared cache', () => {
  it('draws the pages it held at once when remounted on the same key', async () => {
    const fetchPage = pagesOf([['a', 'b'], ['c'], ['d']]);
    const first = renderHook(() =>
      usePagedList({ fetchPage, queryKey: ['cached', 'remount'] })
    );
    await waitFor(() => {
      expect(first.result.current.items).toEqual(['a', 'b']);
    });
    act(() => {
      first.result.current.fetchNext();
    });
    await waitFor(() => {
      expect(first.result.current.pageCount).toBe(2);
    });
    first.unmount();

    const second = renderHook(() =>
      usePagedList({ fetchPage, queryKey: ['cached', 'remount'] })
    );
    expect(second.result.current.items).toEqual(['a', 'b', 'c']);
    expect(second.result.current.isLoading).toBe(false);
    expect(second.result.current.hasMore).toBe(true);
    expect(second.result.current.pageCount).toBe(2);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(fetchPage).toHaveBeenCalledTimes(2);

    act(() => {
      second.result.current.fetchNext();
    });
    await waitFor(() => {
      expect(second.result.current.items).toEqual(['a', 'b', 'c', 'd']);
    });
    expect(fetchPage.mock.calls.at(-1)?.[0]).toBe('c2');
  });

  it('re-reads the pages it held in the background once they are stale', async () => {
    const pages: string[][] = [['a'], ['b'], ['c']];
    const fetchPage = vi.fn(
      (cursor: string | undefined): Promise<CursorPage<string>> => {
        const index = cursor === undefined ? 0 : Number(cursor.slice(1));
        return Promise.resolve({
          items: pages[index] ?? [],
          nextCursor: index + 1 < pages.length ? `c${index + 1}` : null,
        });
      }
    );
    const first = renderHook(() =>
      usePagedList({ fetchPage, queryKey: 'cached-stale', staleTimeMs: 0 })
    );
    await waitFor(() => {
      expect(first.result.current.items).toEqual(['a']);
    });
    act(() => {
      first.result.current.fetchNext();
    });
    await waitFor(() => {
      expect(first.result.current.items).toEqual(['a', 'b']);
    });
    first.unmount();

    pages[0] = ['a2'];
    pages[1] = ['b2'];
    const second = renderHook(() =>
      usePagedList({ fetchPage, queryKey: 'cached-stale', staleTimeMs: 0 })
    );
    expect(second.result.current.items).toEqual(['a', 'b']);
    expect(second.result.current.isLoading).toBe(false);
    await waitFor(() => {
      expect(second.result.current.items).toEqual(['a2', 'b2']);
    });
    expect(fetchPage.mock.calls.slice(2).map(([cursor]) => cursor)).toEqual([
      undefined,
      'c1',
    ]);
    expect(second.result.current.pageCount).toBe(2);
    expect(second.result.current.hasMore).toBe(true);
  });

  it('keeps the held rows and reports the error when a background re-read fails', async () => {
    setPolledQueryData<PagedListSnapshot<string>>(
      'cached-fail',
      { items: ['a'], nextCursor: null, pageCount: 1 },
      { updatedAt: 0 }
    );
    const fetchPage = vi.fn((): Promise<CursorPage<string>> =>
      Promise.reject(new Error('down'))
    );
    const { result } = renderHook(() =>
      usePagedList({ fetchPage, queryKey: 'cached-fail' })
    );
    expect(result.current.items).toEqual(['a']);
    await waitFor(() => {
      expect(result.current.error).toBeInstanceOf(Error);
    });
    expect(result.current.items).toEqual(['a']);
  });

  it('draws a prefetched page one without reading it again', async () => {
    const fetchPage = pagesOf([['a', 'b'], ['c']]);
    await prefetchPagedList({ queryKey: ['cached', 'prefetch'], fetchPage });
    expect(fetchPage).toHaveBeenCalledTimes(1);

    const { result } = renderHook(() =>
      usePagedList({ fetchPage, queryKey: ['cached', 'prefetch'] })
    );
    expect(result.current.items).toEqual(['a', 'b']);
    expect(result.current.isLoading).toBe(false);
    expect(result.current.hasMore).toBe(true);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  it('skips a prefetch while the key holds fresh rows', async () => {
    const fetchPage = pagesOf([['a']]);
    await prefetchPagedList({ queryKey: 'cached-prefetch-twice', fetchPage });
    await prefetchPagedList({ queryKey: 'cached-prefetch-twice', fetchPage });
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  it('reads afresh when the key holds something that is not a list snapshot', async () => {
    setPolledQueryData('cached-foreign', { id: 'not-a-list' });
    const fetchPage = pagesOf([['a']]);
    const { result } = renderHook(() =>
      usePagedList({ fetchPage, queryKey: 'cached-foreign' })
    );
    expect(result.current.items).toBeNull();
    await waitFor(() => {
      expect(result.current.items).toEqual(['a']);
    });
    expect(getPolledQueryData('cached-foreign')).toEqual({
      items: ['a'],
      nextCursor: null,
      pageCount: 1,
      tailCursor: null,
    });
  });

  it('re-reads a key invalidated while no list was mounted on it', async () => {
    const fetchPage = pagesOf([['a']]);
    const first = renderHook(() =>
      usePagedList({ fetchPage, queryKey: 'cached-invalidated' })
    );
    await waitFor(() => {
      expect(first.result.current.items).toEqual(['a']);
    });
    first.unmount();
    expect(isPolledQueryStale('cached-invalidated', 60_000)).toBe(false);

    invalidateQueries('cached-invalidated');
    expect(isPolledQueryStale('cached-invalidated', 60_000)).toBe(true);
    const second = renderHook(() =>
      usePagedList({ fetchPage, queryKey: 'cached-invalidated' })
    );
    expect(second.result.current.items).toEqual(['a']);
    await waitFor(() => {
      expect(fetchPage).toHaveBeenCalledTimes(2);
    });
  });

  it('waits on the auth provider before the first read', async () => {
    let release: (token: string | null) => void = () => undefined;
    const waitForToken = vi.fn(
      () =>
        new Promise<string | null>((resolve) => {
          release = resolve;
        })
    );
    const fetchPage = pagesOf([['a']]);
    const { result } = renderHook(() =>
      usePagedList({
        fetchPage,
        queryKey: 'cached-auth',
        auth: { waitForToken },
      })
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(waitForToken).toHaveBeenCalledTimes(1);
    expect(fetchPage).not.toHaveBeenCalled();

    await act(async () => {
      release('token');
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(result.current.items).toEqual(['a']);
    });
  });

  it('returns a drained list at once when remounted on the same key', async () => {
    const fetchPage = pagesOf([['a'], ['b']]);
    const options = {
      reason: 'export',
      fetchPage,
      queryKey: 'cached-drain',
    } as const;
    const first = renderHook(() => useAllPages(options));
    await waitFor(() => {
      expect(first.result.current.items).toEqual(['a', 'b']);
    });
    first.unmount();

    const second = renderHook(() => useAllPages(options));
    expect(second.result.current.items).toEqual(['a', 'b']);
    expect(second.result.current.isLoading).toBe(false);
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it('drains rather than drawing a cached snapshot that stops short of the end', async () => {
    const fetchPage = pagesOf([['a'], ['b']]);
    await prefetchPagedList({ queryKey: 'cached-partial', fetchPage });
    const { result } = renderHook(() =>
      useAllPages({ reason: 'export', fetchPage, queryKey: 'cached-partial' })
    );
    expect(result.current.items).toBeNull();
    await waitFor(() => {
      expect(result.current.items).toEqual(['a', 'b']);
    });
  });

  it('re-drains a stale drained list in the background and swaps it in whole', async () => {
    setPolledQueryData<PagedListSnapshot<string>>(
      'cached-redrain',
      { items: ['old'], nextCursor: null, pageCount: 1 },
      { updatedAt: 0 }
    );
    const fetchPage = pagesOf([['a'], ['b'], ['c']]);
    const { result } = renderHook(() =>
      useAllPages({ reason: 'export', fetchPage, queryKey: 'cached-redrain' })
    );
    expect(result.current.items).toEqual(['old']);
    await waitFor(() => {
      expect(result.current.items).toEqual(['a', 'b', 'c']);
    });
    expect(fetchPage).toHaveBeenCalledTimes(3);
  });
});

describe('retainPolledQuery', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps an entry past its cache time until released', () => {
    const release = retainPolledQuery('retained', 50);
    setPolledQueryData('retained', 'value', { cacheTimeMs: 10 });
    vi.advanceTimersByTime(1000);
    expect(getPolledQueryData('retained')).toBe('value');

    release();
    release();
    vi.advanceTimersByTime(49);
    expect(getPolledQueryData('retained')).toBe('value');
    vi.advanceTimersByTime(1);
    expect(getPolledQueryData('retained')).toBeUndefined();
  });
});

describe('oldest-first refetchInterval', () => {
  const getKey = (item: Row): string => item.id;

  beforeEach(() => {
    vi.useFakeTimers();
    setVisibility('visible');
    clearPolledQueryCache();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('re-reads the last page read and appends new rows at the bottom', async () => {
    const server: Server = {
      head: [row('a'), row('b')],
      tail: [[row('c')]],
      failHead: false,
    };
    const fetchPage = serverFetcher(server);
    const { result } = renderHook(() =>
      usePagedList({
        fetchPage,
        queryKey: 'oldest-append',
        refetchInterval: 1000,
        getKey,
        order: 'oldest-first',
      })
    );
    await settle();
    act(() => {
      result.current.fetchNext();
    });
    await settle();
    expect(result.current.items).toEqual([row('a'), row('b'), row('c')]);
    expect(result.current.hasMore).toBe(false);

    server.tail = [[row('c', 2), row('d')]];
    await advance(1000);
    expect(fetchPage.mock.calls.at(-1)?.[0]).toBe('c1');
    expect(headReads(fetchPage)).toBe(1);
    expect(result.current.items).toEqual([
      row('a'),
      row('b'),
      row('c', 2),
      row('d'),
    ]);
    expect(result.current.hasMore).toBe(false);
  });

  it('drops a row the last page no longer lists', async () => {
    const server: Server = {
      head: [row('a'), row('b'), row('c')],
      tail: [],
      failHead: false,
    };
    const fetchPage = serverFetcher(server);
    const { result } = renderHook(() =>
      usePagedList({
        fetchPage,
        queryKey: 'oldest-delete',
        refetchInterval: 1000,
        getKey,
        order: 'oldest-first',
      })
    );
    await settle();

    server.head = [row('a'), row('c'), row('d')];
    await advance(1000);
    expect(result.current.items).toEqual([row('a'), row('c'), row('d')]);
  });

  it('turns hasMore on when the last page fills, and fetchNext reads on', async () => {
    const server: Server = { head: [row('a')], tail: [], failHead: false };
    const fetchPage = serverFetcher(server);
    const { result } = renderHook(() =>
      usePagedList({
        fetchPage,
        queryKey: 'oldest-grow',
        refetchInterval: 1000,
        getKey,
        order: 'oldest-first',
      })
    );
    await settle();
    expect(result.current.hasMore).toBe(false);

    server.head = [row('a'), row('b')];
    server.tail = [[row('c')]];
    await advance(1000);
    expect(result.current.items).toEqual([row('a'), row('b')]);
    expect(result.current.hasMore).toBe(true);

    act(() => {
      result.current.fetchNext();
    });
    await settle();
    expect(fetchPage.mock.calls.at(-1)?.[0]).toBe('c1');
    expect(result.current.items).toEqual([row('a'), row('b'), row('c')]);
  });

  it('keeps a drained list on screen while it reads a page the tail grew', async () => {
    const server: Server = { head: [row('a')], tail: [], failHead: false };
    const serve = serverFetcher(server);
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetchPage = vi.fn(
      async (
        cursor: string | undefined,
        context: PageFetchContext
      ): Promise<CursorPage<Row>> => {
        if (cursor === 'c1') {
          await held;
        }
        return serve(cursor, context);
      }
    );
    const { result } = renderHook(() =>
      useAllPages({
        reason: 'completeness-critical',
        fetchPage,
        queryKey: 'oldest-drain',
        refetchInterval: 1000,
        getKey,
        order: 'oldest-first',
      })
    );
    await settle();
    expect(result.current.items).toEqual([row('a')]);

    server.head = [row('a'), row('b')];
    server.tail = [[row('c')]];
    await advance(1000);
    expect(fetchPage.mock.calls.at(-1)?.[0]).toBe('c1');
    expect(result.current.isLoading).toBe(true);
    expect(result.current.items).toEqual([row('a')]);

    release();
    await settle();
    expect(result.current.items).toEqual([row('a'), row('b'), row('c')]);
    expect(result.current.isLoading).toBe(false);
  });

  it('rejects order without refetchInterval at type level', () => {
    const fetchPage = serverFetcher({ head: [], tail: [], failHead: false });
    expectTypeOf({
      fetchPage,
      queryKey: 'k',
      order: 'oldest-first',
    } as const).not.toExtend<PagedListOptions<Row>>();
  });
});
