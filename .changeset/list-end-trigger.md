---
'@webbpulse/api-client': minor
---

Add `useListEndTrigger` to `@webbpulse/api-client/react`: an IntersectionObserver sentinel behind a callback ref that calls `onLoadMore` as a list's end comes into range, never while `loading` or without `hasMore`, and reports whether it is `attached`. Without IntersectionObserver it calls `onLoadMore` as soon as its ref is set, under the same `loading` and `hasMore` rules. `useInfiniteList` now uses it; the one change there is that, without IntersectionObserver, it now reads the next page once the sentinel is set instead of never. Add the `@webbpulse/api-client/testing` entry with `waitForListEndTrigger` and `attachedListEndTriggerCount`, so product tests wait for the observer before firing it.
