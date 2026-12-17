---
'@webbpulse/auth': minor
---

Add `MfaRequestFailed`, a `request-failed` member of `TotpEnrolmentOutcome`, `TotpActivationOutcome`, `TotpDisableOutcome` and `RecoveryCodesOutcome`, carrying the error as `error: ApiError | Error`, plus the `classifyMfaRequestFailure` helper. Callers narrow on `outcome.reason === 'request-failed'` instead of catching and casting.

Behaviour change: `enrolTotp`, `activateTotp`, `disableTotp` and `regenerateRecoveryCodes` now resolve to `request-failed` on a network error, a timeout or an unmodelled non-401 error such as a 500, where they used to throw, and no longer park that error in `state.error`. A 401, including a step-up challenge, and an ended session still throw. `stepUp` is unchanged. A consumer with an exhaustive `switch` on `reason` must handle the new member, and `useTotpPanel` now shows the failure in `error` instead of rejecting.
