import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_LIST_END_ROOT_MARGIN,
  useListEndTrigger,
  type ListEndTriggerOptions,
} from './react.js';
import {
  attachedListEndTriggerCount,
  waitForListEndTrigger,
} from './testing.js';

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
   * Reports every watched element as entering or leaving range.
   *
   * @param isIntersecting - Whether the elements are in range.
   */
  fire(isIntersecting: boolean): void {
    const entries = [...this.targets].map(
      (target) => ({ isIntersecting, target }) as IntersectionObserverEntry
    );
    this.callback(entries, this as unknown as IntersectionObserver);
  }
}

/**
 * The one live observer watching an element.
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

/** The props the rendered hook is driven with. */
type Props = Omit<ListEndTriggerOptions, 'onLoadMore'>;

/**
 * Renders the hook with a spy for `onLoadMore`.
 *
 * @param initialProps - The paging state to start from.
 * @returns The render result and the spy.
 */
function renderTrigger(initialProps: Props) {
  const onLoadMore = vi.fn();
  const rendered = renderHook(
    (props: Props) => useListEndTrigger({ ...props, onLoadMore }),
    { initialProps }
  );
  return { ...rendered, onLoadMore };
}

beforeEach(() => {
  FakeIntersectionObserver.instances = [];
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useListEndTrigger', () => {
  it('calls onLoadMore when the sentinel comes into range', () => {
    const { result, onLoadMore } = renderTrigger({
      hasMore: true,
      loading: false,
    });
    act(() => {
      result.current.ref(document.createElement('div'));
    });
    expect(onLoadMore).not.toHaveBeenCalled();
    act(() => {
      liveObserver().fire(true);
    });
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it('does not call onLoadMore while loading', () => {
    const { result, onLoadMore, rerender } = renderTrigger({
      hasMore: true,
      loading: true,
    });
    act(() => {
      result.current.ref(document.createElement('div'));
    });
    act(() => {
      liveObserver().fire(true);
    });
    expect(onLoadMore).not.toHaveBeenCalled();
    rerender({ hasMore: true, loading: true });
    expect(onLoadMore).not.toHaveBeenCalled();
  });

  it('does not call onLoadMore when there is no more', () => {
    const { result, onLoadMore } = renderTrigger({
      hasMore: false,
      loading: false,
    });
    act(() => {
      result.current.ref(document.createElement('div'));
    });
    act(() => {
      liveObserver().fire(true);
    });
    expect(onLoadMore).not.toHaveBeenCalled();
  });

  it('calls onLoadMore again once loading clears while still in range', () => {
    const { result, onLoadMore, rerender } = renderTrigger({
      hasMore: true,
      loading: false,
    });
    act(() => {
      result.current.ref(document.createElement('div'));
    });
    act(() => {
      liveObserver().fire(true);
    });
    expect(onLoadMore).toHaveBeenCalledTimes(1);
    rerender({ hasMore: true, loading: true });
    expect(onLoadMore).toHaveBeenCalledTimes(1);
    rerender({ hasMore: true, loading: false });
    expect(onLoadMore).toHaveBeenCalledTimes(2);
  });

  it('calls onLoadMore again when pageCount changes while still in range', () => {
    const { result, onLoadMore, rerender } = renderTrigger({
      hasMore: true,
      loading: false,
      pageCount: 1,
    });
    act(() => {
      result.current.ref(document.createElement('div'));
    });
    act(() => {
      liveObserver().fire(true);
    });
    expect(onLoadMore).toHaveBeenCalledTimes(1);
    rerender({ hasMore: true, loading: false, pageCount: 2 });
    expect(onLoadMore).toHaveBeenCalledTimes(2);
    rerender({ hasMore: true, loading: true, pageCount: 3 });
    rerender({ hasMore: false, loading: false, pageCount: 4 });
    expect(onLoadMore).toHaveBeenCalledTimes(2);
    act(() => {
      liveObserver().fire(false);
    });
    rerender({ hasMore: true, loading: false, pageCount: 5 });
    expect(onLoadMore).toHaveBeenCalledTimes(2);
  });

  it('does not call onLoadMore again once the sentinel has left range', () => {
    const { result, onLoadMore, rerender } = renderTrigger({
      hasMore: true,
      loading: false,
    });
    act(() => {
      result.current.ref(document.createElement('div'));
    });
    act(() => {
      liveObserver().fire(true);
    });
    rerender({ hasMore: true, loading: true });
    act(() => {
      liveObserver().fire(false);
    });
    rerender({ hasMore: true, loading: false });
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it('does not call onLoadMore again for a new onLoadMore identity', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { result, rerender } = renderHook(
      ({ onLoadMore }: { onLoadMore: () => void }) =>
        useListEndTrigger({ hasMore: true, loading: false, onLoadMore }),
      { initialProps: { onLoadMore: first } }
    );
    act(() => {
      result.current.ref(document.createElement('div'));
    });
    act(() => {
      liveObserver().fire(true);
    });
    rerender({ onLoadMore: second });
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
  });

  it('passes rootMargin and root to the observer', () => {
    const root = document.createElement('section');
    const { result } = renderTrigger({
      hasMore: true,
      loading: false,
      rootMargin: '0px 0px 250px 0px',
      root,
    });
    act(() => {
      result.current.ref(document.createElement('div'));
    });
    const observer = liveObserver();
    expect(observer.options?.rootMargin).toBe('0px 0px 250px 0px');
    expect(observer.options?.root).toBe(root);
  });

  it('defaults rootMargin to 400px', () => {
    const { result } = renderTrigger({ hasMore: true, loading: false });
    act(() => {
      result.current.ref(document.createElement('div'));
    });
    expect(liveObserver().options?.rootMargin).toBe(
      DEFAULT_LIST_END_ROOT_MARGIN
    );
    expect(DEFAULT_LIST_END_ROOT_MARGIN).toBe('400px');
  });

  it('disconnects on unmount', () => {
    const { result, unmount } = renderTrigger({
      hasMore: true,
      loading: false,
    });
    act(() => {
      result.current.ref(document.createElement('div'));
    });
    const observer = liveObserver();
    unmount();
    expect(observer.disconnected).toBe(true);
    expect(attachedListEndTriggerCount()).toBe(0);
  });

  it('disconnects and watches the new element when the ref changes', () => {
    const { result, onLoadMore } = renderTrigger({
      hasMore: true,
      loading: false,
    });
    const first = document.createElement('div');
    const second = document.createElement('div');
    act(() => {
      result.current.ref(first);
    });
    const firstObserver = liveObserver();
    act(() => {
      result.current.ref(second);
    });
    expect(firstObserver.disconnected).toBe(true);
    const secondObserver = liveObserver();
    expect([...secondObserver.targets]).toEqual([second]);
    act(() => {
      secondObserver.fire(true);
    });
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it('reports attached while an observer is live', () => {
    const { result } = renderTrigger({ hasMore: true, loading: false });
    expect(result.current.attached).toBe(false);
    act(() => {
      result.current.ref(document.createElement('div'));
    });
    expect(result.current.attached).toBe(true);
    act(() => {
      result.current.ref(null);
    });
    expect(result.current.attached).toBe(false);
  });
});

describe('useListEndTrigger without IntersectionObserver', () => {
  beforeEach(() => {
    vi.stubGlobal('IntersectionObserver', undefined);
  });

  it('calls onLoadMore as soon as the ref is set', () => {
    const { result, onLoadMore } = renderTrigger({
      hasMore: true,
      loading: false,
    });
    expect(onLoadMore).not.toHaveBeenCalled();
    act(() => {
      result.current.ref(document.createElement('div'));
    });
    expect(onLoadMore).toHaveBeenCalledTimes(1);
    expect(result.current.attached).toBe(true);
    expect(attachedListEndTriggerCount()).toBe(1);
  });

  it('does not call onLoadMore while loading', () => {
    const { result, onLoadMore } = renderTrigger({
      hasMore: true,
      loading: true,
    });
    act(() => {
      result.current.ref(document.createElement('div'));
    });
    expect(onLoadMore).not.toHaveBeenCalled();
  });

  it('does not call onLoadMore when there is no more', () => {
    const { result, onLoadMore } = renderTrigger({
      hasMore: false,
      loading: false,
    });
    act(() => {
      result.current.ref(document.createElement('div'));
    });
    expect(onLoadMore).not.toHaveBeenCalled();
  });

  it('calls onLoadMore again each time loading clears while hasMore holds', () => {
    const { result, onLoadMore, rerender } = renderTrigger({
      hasMore: true,
      loading: false,
    });
    act(() => {
      result.current.ref(document.createElement('div'));
    });
    expect(onLoadMore).toHaveBeenCalledTimes(1);
    rerender({ hasMore: true, loading: true });
    rerender({ hasMore: true, loading: false });
    expect(onLoadMore).toHaveBeenCalledTimes(2);
    rerender({ hasMore: false, loading: true });
    rerender({ hasMore: false, loading: false });
    expect(onLoadMore).toHaveBeenCalledTimes(2);
  });

  it('detaches and stops when the ref is cleared', () => {
    const { result, onLoadMore, rerender } = renderTrigger({
      hasMore: true,
      loading: true,
    });
    act(() => {
      result.current.ref(document.createElement('div'));
    });
    act(() => {
      result.current.ref(null);
    });
    expect(result.current.attached).toBe(false);
    expect(attachedListEndTriggerCount()).toBe(0);
    rerender({ hasMore: true, loading: false });
    expect(onLoadMore).not.toHaveBeenCalled();
  });

  it('resolves waitForListEndTrigger once the ref is set', async () => {
    const { result } = renderTrigger({ hasMore: true, loading: false });
    const waiting = waitForListEndTrigger();
    act(() => {
      result.current.ref(document.createElement('div'));
    });
    await expect(waiting).resolves.toBeUndefined();
  });
});

describe('waitForListEndTrigger', () => {
  it('resolves once a trigger attaches', async () => {
    const { result } = renderTrigger({ hasMore: true, loading: false });
    let settled = false;
    const waiting = waitForListEndTrigger().then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    act(() => {
      result.current.ref(document.createElement('div'));
    });
    await waiting;
    expect(settled).toBe(true);
    expect(attachedListEndTriggerCount()).toBe(1);
  });

  it('resolves at once when a trigger is already attached', async () => {
    const { result } = renderTrigger({ hasMore: true, loading: false });
    act(() => {
      result.current.ref(document.createElement('div'));
    });
    await expect(waitForListEndTrigger()).resolves.toBeUndefined();
  });

  it('waits for the requested count', async () => {
    const first = renderTrigger({ hasMore: true, loading: false });
    const second = renderTrigger({ hasMore: true, loading: false });
    act(() => {
      first.result.current.ref(document.createElement('div'));
    });
    let settled = false;
    const waiting = waitForListEndTrigger({ count: 2 }).then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    act(() => {
      second.result.current.ref(document.createElement('div'));
    });
    await waiting;
    expect(settled).toBe(true);
  });

  it('rejects when no trigger attaches in time', async () => {
    await expect(waitForListEndTrigger({ timeoutMs: 10 })).rejects.toThrow(
      /Expected 1 attached list-end trigger\(s\) within 10ms, found 0/
    );
  });
});
