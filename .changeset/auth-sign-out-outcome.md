---
'@webbpulse/auth': minor
---

`AuthClient.logout()` resolves to `confirmed`, `partial` or `unconfirmed`, and the auth state has a new `signOutUnconfirmed` field, so an application can say when the server has not confirmed a sign-out. An unconfirmed sign-out is finished on the next page load, for this device's session only even after `logout({ everywhere: true })`, and repeated from the same page only when the server answers 503 with `SIGN_OUT_INCOMPLETE`. No refresh is sent after a sign-out until someone signs in or the page reloads. Code that builds an `AuthState` by hand needs the new `signOutUnconfirmed: false` field, and a subclass that overrides `logout` must return the outcome. `SessionManager` is unchanged.
