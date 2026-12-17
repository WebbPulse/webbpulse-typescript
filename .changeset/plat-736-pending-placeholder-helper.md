---
'@webbpulse/vitest-config': minor
---

Add `@webbpulse/vitest-config/pending`: `expectNoPlaceholderWhilePending` renders a component with every `fetch` held pending, waits past the 150 ms show delay and fails if empty-value text such as "No project", "Unknown", "None", "N/A" or a whole-cell dash appears; `reportPlaceholderWhilePending` logs the matches instead of failing, and `findPlaceholderText` runs the match on a rendered element. The patterns are configurable (PLAT-736).
