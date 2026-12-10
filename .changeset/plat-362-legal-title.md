---
"@webbpulse/app-shell": patch
---

`LegalPage` now accepts any React node as `title`, so a product can style part of the heading, such as an accent word, instead of only the whole `<h1>` through `classNames.title`. String titles render exactly as before, so no consumer change is needed.
