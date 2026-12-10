---
'@webbpulse/api-client': patch
'@webbpulse/auth': patch
---

Narrow the remaining type assertions behind type guards and typed response bodies, and drop the line-scoped lint disables that covered them. Behaviour is unchanged for valid input. The classify\*Error helpers lose their unused second type parameter.
