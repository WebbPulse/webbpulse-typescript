---
'@webbpulse/vitest-config': minor
---

Add `createPendingGate` and a `pending` option to `expectNoPlaceholderWhilePending` and `reportPlaceholderWhilePending`, so tests that mock their API modules with `vi.mock` can hold a call pending through a gate's promise instead of the global `fetch` swap. The fetch path, the 150 ms show delay and fake-timer handling are unchanged (PLAT-749).
