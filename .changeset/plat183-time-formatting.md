---
'@webbpulse/app-shell': minor
---

Add `@webbpulse/app-shell/time`: `formatRelative` and `formatDateTime` on `Intl.RelativeTimeFormat` and `Intl.DateTimeFormat`, with injectable `now`, `locale` and `timeZone`; `relativeDistance` for the same thresholds without wording; `useNow(intervalMs)`, one shared timer per interval that runs only while read; and a `RelativeTime` `<time>` element kept current by it.
