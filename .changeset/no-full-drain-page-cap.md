---
'@webbpulse/eslint-config': patch
---

`webbpulse-perf/no-full-drain` now also reports cursor drains whose loop condition is a page counter or `while (true)`: a loop body that reassigns a cursor from an awaited page and exits through a `break` or `return` guarded by a cursor check.
