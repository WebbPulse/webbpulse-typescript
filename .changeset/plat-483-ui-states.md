---
'@webbpulse/ui': minor
---

Add `ThemeToggle`, `CopyButton` with `useCopy`, `Skeleton` and `SkeletonRows`, `EmptyState`, `LoadError`, and `OfflineBanner` with `useBrowserOnline` (PLAT-483). `ThemeToggle` reads and cycles any store shaped like the app-shell `ThemeStore` (`subscribe`, `getSnapshot`, `getServerSnapshot`, `toggle`) without depending on app-shell. `useCopy` writes to the clipboard and holds a `copied` or `failed` status for `resetAfter` milliseconds; `CopyButton` shows that status in place. `LoadError` is an alert with a retry button, `EmptyState` a centred message with an optional title, icon and action, and `OfflineBanner` a polite status shown while the `online` prop, or `navigator.onLine` when it is left out, reads offline. `tokens.css` gains `--wp-skeleton-duration` and `--wp-skeleton-height`.
