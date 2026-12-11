---
'@webbpulse/discovery': minor
---

Take `@webbpulse/auth` as a peer dependency, accepting `>=0.37.0 <1`, instead of a
regular `^0.38.0` dependency. Bumping auth alone no longer nests a second copy of
auth under discovery, and an auth minor release no longer needs a matching
discovery release. Consumers must list `@webbpulse/auth` in their own
dependencies; every current consumer already does.
