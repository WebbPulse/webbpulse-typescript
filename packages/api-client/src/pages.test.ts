import { describe, expect, expectTypeOf, it, vi } from 'vitest';

import {
  PageLimitError,
  readAllPages,
  type CursorPage,
  type PageFetchContext,
  type ReadAllPagesOptions,
} from './index.js';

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

describe('readAllPages', () => {
  it('reads every page in order and resolves with all the rows', async () => {
    const fetchPage = pagesOf([['a', 'b'], ['c'], ['d']]);
    await expect(
      readAllPages({ reason: 'export', fetchPage })
    ).resolves.toEqual(['a', 'b', 'c', 'd']);
    expect(fetchPage.mock.calls.map(([cursor]) => cursor)).toEqual([
      undefined,
      'c1',
      'c2',
    ]);
  });

  it('stops at a cursor it has already read with', async () => {
    const fetchPage = vi.fn(
      (cursor: string | undefined): Promise<CursorPage<string>> =>
        Promise.resolve(
          cursor === undefined
            ? { items: ['a'], nextCursor: 'c1' }
            : { items: ['b'], nextCursor: 'c1' }
        )
    );
    await expect(
      readAllPages({ reason: 'bulk-edit', fetchPage })
    ).resolves.toEqual(['a', 'b']);
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it('replaces a row a later page repeats when given getKey', async () => {
    const fetchPage = pagesOf([
      ['a', 'b'],
      ['b', 'c'],
    ]);
    await expect(
      readAllPages({
        reason: 'client-side-aggregate',
        fetchPage,
        getKey: (item) => item,
      })
    ).resolves.toEqual(['a', 'b', 'c']);
  });

  it('passes the signal to every page and stops when it aborts', async () => {
    const controller = new AbortController();
    const fetchPage = vi.fn(
      (
        cursor: string | undefined,
        context: PageFetchContext
      ): Promise<CursorPage<string>> => {
        expect(context.signal).toBe(controller.signal);
        if (cursor === 'c1') {
          controller.abort(new Error('left the page'));
        }
        return Promise.resolve({
          items: [cursor ?? 'head'],
          nextCursor: cursor === undefined ? 'c1' : 'c2',
        });
      }
    );
    await expect(
      readAllPages({
        reason: 'export',
        fetchPage,
        signal: controller.signal,
      })
    ).rejects.toThrow('left the page');
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it('rejects with what it read when pages are left past maxPages', async () => {
    const fetchPage = pagesOf([['a'], ['b'], ['c']]);
    const read = readAllPages({
      reason: 'completeness-critical',
      fetchPage,
      maxPages: 2,
    });
    await expect(read).rejects.toBeInstanceOf(PageLimitError);
    await read.catch((thrown: unknown) => {
      expect(thrown).toMatchObject({
        items: ['a', 'b'],
        pageCount: 2,
        nextCursor: 'c2',
        reason: 'completeness-critical',
      });
    });
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it('resolves when the list ends exactly at maxPages', async () => {
    const fetchPage = pagesOf([['a'], ['b']]);
    await expect(
      readAllPages({ reason: 'export', fetchPage, maxPages: 2 })
    ).resolves.toEqual(['a', 'b']);
  });

  it('requires a reason from the closed set at type level', () => {
    const fetchPage = pagesOf([]);
    expectTypeOf({ fetchPage }).not.toExtend<ReadAllPagesOptions<string>>();
    expectTypeOf({ reason: 'because', fetchPage }).not.toExtend<
      ReadAllPagesOptions<string>
    >();
    expectTypeOf({
      reason: 'export',
      fetchPage,
    } as const).toExtend<ReadAllPagesOptions<string>>();
  });
});
