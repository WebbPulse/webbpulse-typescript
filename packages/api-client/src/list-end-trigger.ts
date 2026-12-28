/**
 * The list-end sentinel: an IntersectionObserver behind a callback ref that
 * asks for more rows as the end of a list comes into range. It renders nothing
 * and carries no styles.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import { markListEndTriggerAttached } from './list-end-registry.js';

/** The sentinel's default `rootMargin`: reach ahead by 400 pixels. */
export const DEFAULT_LIST_END_ROOT_MARGIN = '400px';

/** Options for {@link useListEndTrigger}. */
export interface ListEndTriggerOptions {
  /** Whether another page exists. Nothing is asked for while it is false. */
  hasMore: boolean;
  /** True while a page is in flight. Nothing is asked for while it is true. */
  loading: boolean;
  /**
   * How many pages have been read, such as `pageCount` from `usePagedList`.
   * When it changes while the element is still in range, `onLoadMore` is
   * called again, under the same `loading` and `hasMore` rules. Pass it when a
   * page can resolve at once: React may then batch `loading` turning on and
   * off into one render, where the trigger never sees it clear.
   */
  pageCount?: number;
  /**
   * Asks for the next page. Read through a ref, so an inline closure is fine
   * and a new identity never fires it again on its own.
   */
  onLoadMore: () => void;
  /**
   * The IntersectionObserver `rootMargin`, so the next page is asked for
   * before the sentinel is actually on screen. Defaults to
   * {@link DEFAULT_LIST_END_ROOT_MARGIN}.
   */
  rootMargin?: string;
  /**
   * The IntersectionObserver root: the scrolling element, or null or absent
   * for the viewport.
   */
  root?: Element | Document | null;
}

/** What {@link useListEndTrigger} returns. */
export interface ListEndTriggerResult {
  /** A callback ref for the element at the end of the list. */
  ref: (node: Element | null) => void;
  /**
   * True while the trigger is live on an element: an observer is watching
   * it, or, where IntersectionObserver does not exist, the element is set and
   * treated as in range. False before the ref is set and after it is cleared.
   */
  attached: boolean;
}

/**
 * Watches the element at the end of a list and calls `onLoadMore` when it
 * comes within `rootMargin` of the root. It never calls it while `loading` is
 * true or `hasMore` is false. When `loading` clears, or `hasMore` turns true,
 * while the element is still in range, it calls `onLoadMore` again, so a page
 * too short to push the end out of range is followed by the next one. A change
 * of `pageCount` does the same, for a page that lands before `loading` renders.
 *
 * Without IntersectionObserver the element counts as in range as soon as the
 * ref is set: `attached` turns true and `onLoadMore` is called straight away,
 * still never while `loading` is true or `hasMore` is false, and again each
 * time `loading` clears while `hasMore` holds. A list that loads early beats
 * rows that can never be reached. Each attached trigger, observed or not, is
 * counted for `waitForListEndTrigger` from `@webbpulse/api-client/testing`.
 *
 * @param options - The paging state, the load callback and the observer
 *   settings.
 * @example
 * ```tsx
 * const trigger = useListEndTrigger({
 *   hasMore: page.hasMore,
 *   loading: page.isFetchingNext,
 *   onLoadMore: page.fetchNext,
 * });
 * return <div ref={trigger.ref} />;
 * ```
 * @returns The callback ref and whether its observer is live.
 */
export function useListEndTrigger(
  options: ListEndTriggerOptions
): ListEndTriggerResult {
  const {
    hasMore,
    loading,
    pageCount,
    onLoadMore,
    rootMargin = DEFAULT_LIST_END_ROOT_MARGIN,
    root = null,
  } = options;

  const [node, setNode] = useState<Element | null>(null);
  const [inRange, setInRange] = useState(false);
  const [attached, setAttached] = useState(false);

  const onLoadMoreRef = useRef(onLoadMore);
  onLoadMoreRef.current = onLoadMore;

  const ref = useCallback((next: Element | null): void => {
    setNode(next);
  }, []);

  useEffect(() => {
    if (node === null) {
      return;
    }
    if (typeof IntersectionObserver === 'undefined') {
      const detachFallback = markListEndTriggerAttached();
      setAttached(true);
      setInRange(true);
      return () => {
        detachFallback();
        setAttached(false);
        setInRange(false);
      };
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (entry !== undefined) {
          setInRange(entry.isIntersecting);
        }
      },
      { root, rootMargin }
    );
    observer.observe(node);
    const detach = markListEndTriggerAttached();
    setAttached(true);
    return () => {
      observer.disconnect();
      detach();
      setAttached(false);
      setInRange(false);
    };
  }, [node, root, rootMargin]);

  const ready = hasMore && !loading;

  useEffect(() => {
    if (inRange && ready) {
      onLoadMoreRef.current();
    }
  }, [inRange, ready, pageCount]);

  return { ref, attached };
}
