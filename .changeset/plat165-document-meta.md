---
'@webbpulse/app-shell': minor
---

Add `@webbpulse/app-shell/meta`: `createDocumentMeta(site)` binds `useDocumentMeta`, a `DocumentMetaSink` context for prerender collection, and `canonicalUrl`, `documentTitle` and `resolveMeta` helpers to one site. The hook upserts the title, description, Open Graph, Twitter, canonical and robots tags, removes the canonical link for `noindex` pages, normalises trailing slashes, and can restore the previous head on unmount with `restoreOnUnmount`.
