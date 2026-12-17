---
'@webbpulse/auth': minor
'@webbpulse/billing': minor
'@webbpulse/tenancy': minor
---

`@webbpulse/api-client` is now a peer dependency of `@webbpulse/auth`, `@webbpulse/billing` and `@webbpulse/tenancy`, accepted from 0.27.0 up to the next major (`>=0.27.0 <1`), and `@webbpulse/tenancy` is a peer of `@webbpulse/billing` from 0.2.5 (`>=0.2.5 <1`). Install them alongside: `npm install @webbpulse/auth @webbpulse/api-client`. As regular dependencies with a 0.x caret, a product that bumped api-client past the minor these packages were built with got a second, nested api-client with its own error classes and React context, which broke `instanceof` checks and `AuthProvider`. With peers the app's single copy is used, and an api-client minor no longer forces a matching bump of auth, billing and tenancy. A product that did not already list `@webbpulse/api-client` (or, for billing, `@webbpulse/tenancy`) in its own dependencies must add it.
