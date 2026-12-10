---
'@webbpulse/api-client': minor
---

Add `errorMessage(error, fallback, options?)` (PLAT-214): turns anything a request rejected with into a renderable sentence. An `ApiError` with a structured body yields the envelope message, a FastAPI `detail` string or a 422's joined validation messages; `options.overrides` replaces the wording per `error_code`; a network failure, timeout, plain `Error`, raw text body or non error yields the caller's fallback, so runtime text never reaches the page. Also exports the `ErrorMessageOptions` and `ErrorMessageOverride` types.
