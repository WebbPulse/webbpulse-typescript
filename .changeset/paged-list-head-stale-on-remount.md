---
'@webbpulse/api-client': patch
---

A polled `usePagedList` or `useAllPages` mounted again on stale rows, such as after an unmount cut short or failed the reload an invalidation started, now reads page one at once instead of waiting a full `refetchInterval`.
