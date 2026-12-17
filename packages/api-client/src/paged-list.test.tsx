import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  invalidateQueries,
  useAllPages,
  usePagedList,
  type AllPagesOptions,
  type CursorPage,
  type PageFetchContext,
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
