---
'@webbpulse/api-client': minor
---

`usePagedList` takes an optional `refetchInterval`, in milliseconds, with a `getKey` the options type requires alongside it. Each tick re-reads page one only through `usePolledQuery`, puts rows with a new key on top and replaces rows already held in place, and keeps later pages, the cursor and `hasMore`. Ticks pause while the document is hidden, abort on unmount or a key change, and a failed tick leaves the list as it was. The shared options are now `PagedListBaseOptions`, which `AllPagesOptions` extends.
