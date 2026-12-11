---
'@webbpulse/api-client': minor
---

Add `setPolledQueryData(key, dataOrUpdater, { updatedAt?, cacheTimeMs? })` and `getPolledQueryData(key, parse?)` to `@webbpulse/api-client/react`, so a list response can seed detail entries and a mutation's answer can be written without a refetch. `usePolledQuery` takes `initialData` (with `initialDataUpdatedAt`), which counts as fresh by `staleTimeMs`, and `placeholderData`, which is shown but never cached and is reported by the new `isPlaceholderData` result field.
