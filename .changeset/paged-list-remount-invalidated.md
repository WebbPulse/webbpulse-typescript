---
'@webbpulse/api-client': patch
---

A polled `usePagedList` or `useAllPages` mounted again on a key invalidated while it was unmounted now reads page one at once instead of waiting a full `refetchInterval` to show the new rows.
