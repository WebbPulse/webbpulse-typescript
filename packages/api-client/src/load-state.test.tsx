import { act, renderHook } from '@testing-library/react';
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
  DEFAULT_LOAD_STATE_DELAY_MS,
  useLoadState,
  type LoadState,
  type LoadStateInput,
  type PagedListResult,
  type PolledQueryResult,
} from './react.js';

interface Project {
  name: string;
}

/**
 * Builds hand-spelled query flags.
 *
 * @param overrides - The flags that differ from a pending query.
 * @returns The flags.
 */
function query<D>(
  overrides: Partial<LoadStateInput<D>> = {}
): LoadStateInput<D> {
  return { isPending: true, isError: false, data: undefined, ...overrides };
}

/**
 * Builds a `usePolledQuery` result.
 *
 * @param overrides - The fields that differ from a loading query.
 * @returns The result.
 */
function polled<D>(
  overrides: Partial<PolledQueryResult<D>> = {}
): PolledQueryResult<D> {
  return {
    data: null,
    error: null,
    isLoading: true,
    isFetching: true,
    isStale: false,
    isPlaceholderData: false,
    lastUpdatedAt: null,
    refetch: () => Promise.resolve(),
    ...overrides,
  };
}

/**
 * Builds a `usePagedList` result.
 *
 * @param overrides - The fields that differ from a list reading page one.
 * @returns The result.
 */
function paged<T>(
  overrides: Partial<PagedListResult<T>> = {}
): PagedListResult<T> {
  return {
    items: null,
    hasMore: false,
    isLoading: true,
    isFetchingNext: false,
    error: null,
    pageCount: 0,
    fetchNext: () => undefined,
    refetch: () => undefined,
    ...overrides,
  };
}

/**
 * Moves the faked clock inside `act`, so timer driven state updates flush.
 *
 * @param ms - Milliseconds to advance.
 */
function advance(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

describe('useLoadState', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('defaults the show delay to 150 ms', () => {
    expect(DEFAULT_LOAD_STATE_DELAY_MS).toBe(150);
  });

  it('stays idle-pending before 150 ms and reads loading after it', () => {
    const { result } = renderHook(() => useLoadState(query<Project>()));
    expect(result.current.status).toBe('idle-pending');
    advance(149);
    expect(result.current.status).toBe('idle-pending');
    advance(1);
    expect(result.current.status).toBe('loading');
  });

  it('goes straight to ready when data lands inside the delay', () => {
    const { result, rerender } = renderHook(
      (source: LoadStateInput<Project>) => useLoadState(source),
      { initialProps: query<Project>() }
    );
    advance(100);
    rerender(query({ isPending: false, data: { name: 'Atlas' } }));
    expect(result.current).toEqual({
      status: 'ready',
      data: { name: 'Atlas' },
    });
    advance(500);
    expect(result.current.status).toBe('ready');
  });

  it('moves from loading to ready, empty and error as the source settles', () => {
    const { result, rerender } = renderHook(
      (source: LoadStateInput<readonly Project[]>) => useLoadState(source),
      { initialProps: query<readonly Project[]>() }
    );
    advance(150);
    expect(result.current.status).toBe('loading');

    rerender(
      query<readonly Project[]>({ isPending: false, data: [{ name: 'Atlas' }] })
    );
    expect(result.current).toEqual({
      status: 'ready',
      data: [{ name: 'Atlas' }],
    });

    rerender(query<readonly Project[]>({ isPending: false, data: [] }));
    expect(result.current).toEqual({ status: 'empty', data: [] });

    const failure = new Error('boom');
    rerender(query({ isPending: false, isError: true, error: failure }));
    expect(result.current).toEqual({ status: 'error', error: failure });
  });

  it('restarts the delay for each new wait', () => {
    const { result, rerender } = renderHook(
      (source: LoadStateInput<Project>) => useLoadState(source),
      { initialProps: query<Project>() }
    );
    advance(150);
    expect(result.current.status).toBe('loading');
    rerender(query({ isPending: false, data: { name: 'Atlas' } }));
    rerender(query<Project>());
    expect(result.current.status).toBe('idle-pending');
    advance(150);
    expect(result.current.status).toBe('loading');
  });

  it('reads null or undefined data after success as empty', () => {
    const { result, rerender } = renderHook(
      (source: LoadStateInput<Project>) => useLoadState(source),
      { initialProps: query<Project>({ isPending: false, data: null }) }
    );
    expect(result.current).toEqual({ status: 'empty', data: null });
    rerender(query<Project>({ isPending: false, data: undefined }));
    expect(result.current).toEqual({ status: 'empty', data: null });
  });

  it('treats placeholder data as loading, not ready', () => {
    const { result, rerender } = renderHook(
      (source: LoadStateInput<readonly Project[]>) => useLoadState(source),
      {
        initialProps: query<readonly Project[]>({
          isPending: false,
          isPlaceholderData: true,
          data: [{ name: 'Placeholder' }],
        }),
      }
    );
    expect(result.current.status).toBe('idle-pending');
    advance(150);
    expect(result.current.status).toBe('loading');
    rerender(
      query<readonly Project[]>({ isPending: false, data: [{ name: 'Atlas' }] })
    );
    expect(result.current).toEqual({
      status: 'ready',
      data: [{ name: 'Atlas' }],
    });
  });

  it('keeps ready data on screen through a failed refetch', () => {
    const { result } = renderHook(() =>
      useLoadState(
        query<Project>({
          isPending: false,
          isError: true,
          error: new Error('refetch failed'),
          data: { name: 'Atlas' },
        })
      )
    );
    expect(result.current).toEqual({
      status: 'ready',
      data: { name: 'Atlas' },
    });
  });

  it('takes the show delay from options or inline', () => {
    const fromOptions = renderHook(() =>
      useLoadState(query<Project>(), { delayMs: 400 })
    );
    const inline = renderHook(() =>
      useLoadState(query<Project>({ delayMs: 50 }))
    );
    advance(50);
    expect(inline.result.current.status).toBe('loading');
    expect(fromOptions.result.current.status).toBe('idle-pending');
    advance(350);
    expect(fromOptions.result.current.status).toBe('loading');
  });

  it('shows loading at once when the delay is zero', () => {
    const { result } = renderHook(() =>
      useLoadState(query<Project>(), { delayMs: 0 })
    );
    expect(result.current.status).toBe('loading');
  });

  it('applies a custom emptiness test', () => {
    const { result } = renderHook(() =>
      useLoadState(query<Project>({ isPending: false, data: { name: '' } }), {
        isEmpty: (project) => project.name === '',
      })
    );
    expect(result.current).toEqual({ status: 'empty', data: { name: '' } });
  });

  it('accepts a polled query result', () => {
    const { result, rerender } = renderHook(
      (source: PolledQueryResult<Project>) => useLoadState(source),
      { initialProps: polled<Project>() }
    );
    advance(150);
    expect(result.current.status).toBe('loading');

    rerender(
      polled({
        isLoading: false,
        isPlaceholderData: true,
        data: { name: 'Placeholder' },
      })
    );
    expect(result.current.status).toBe('loading');

    rerender(polled({ isLoading: false, data: { name: 'Atlas' } }));
    expect(result.current).toEqual({
      status: 'ready',
      data: { name: 'Atlas' },
    });

    const failure = new Error('boom');
    rerender(polled<Project>({ isLoading: false, error: failure }));
    expect(result.current).toEqual({ status: 'error', error: failure });
  });

  it('accepts a paged list result with its rows as the data', () => {
    const { result, rerender } = renderHook(
      (source: PagedListResult<Project>) => useLoadState(source),
      { initialProps: paged<Project>() }
    );
    expect(result.current.status).toBe('idle-pending');
    advance(150);
    expect(result.current.status).toBe('loading');

    rerender(paged({ isLoading: false, items: [] }));
    expect(result.current).toEqual({ status: 'empty', data: [] });

    rerender(paged({ isLoading: false, items: [{ name: 'Atlas' }] }));
    expect(result.current).toEqual({
      status: 'ready',
      data: [{ name: 'Atlas' }],
    });

    const failure = new Error('boom');
    rerender(paged<Project>({ isLoading: false, error: failure }));
    expect(result.current).toEqual({ status: 'error', error: failure });
  });

  it('narrows data in the ready branch', () => {
    const { result } = renderHook(() =>
      useLoadState(query<Project>({ isPending: false, data: { name: 'A' } }))
    );
    const state = result.current;
    expectTypeOf(state).toEqualTypeOf<LoadState<Project>>();
    if (state.status === 'ready') {
      expectTypeOf(state.data).toEqualTypeOf<Project>();
    }
    const list = renderHook(() =>
      useLoadState(paged<Project>({ isLoading: false, items: [] }))
    ).result.current;
    if (list.status === 'ready') {
      expectTypeOf(list.data).toEqualTypeOf<readonly Project[]>();
    }
  });
});
