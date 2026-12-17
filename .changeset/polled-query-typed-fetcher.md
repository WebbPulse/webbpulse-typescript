---
'@webbpulse/api-client': minor
---

`usePolledQuery` keeps a typed fetcher's result type when no `parse` is given, so a fetcher that already returns validated data, such as a client call with its own `parse`, no longer has to be parsed a second time to type `data`. On that form `initialData` and `placeholderData` take the fetcher's type, exported as `TypedPolledQueryOptions<T>`. An untyped fetcher still leaves `data` as `unknown`, and the `parse` form is unchanged.

Migration: a caller that passed a typed fetcher without `parse` and narrowed the `unknown` `data` now gets the fetcher's type, so the narrowing can go. A raw `initialData` or `placeholderData` of another type than the fetcher's is now a type error: pass `parse`, or give the seed the fetcher's type.
