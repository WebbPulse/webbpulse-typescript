/**
 * The headless step-up dialog: the state a "Confirm it is you" prompt keeps
 * around a {@link StepUpGate}. Which typed factor is selected, remembered per
 * browser when asked, the last failure as an identity error code, and the
 * lockout after too many wrong answers. Each product keeps its own markup and
 * copy.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  type AuthErrorCode,
  describeAuthError,
  getAuthErrorCode,
} from './errors.js';
import {
  DEFAULT_LOCKOUT_FALLBACK_SECONDS,
  lockoutSeconds,
  type StepUpFailure,
  type StepUpGate,
} from './step-up-react.js';

/**
 * A typed way to confirm: an authenticator or recovery code, which the server
 * tells apart, or the password. A passkey is a separate action, not a factor
 * the form switches to.
 */
export type StepUpFactor = 'code' | 'password';

/** Options for `useStepUpDialog`. */
export interface StepUpDialogOptions {
  /**
   * The `localStorage` key the last typed factor that worked is remembered
   * under. Without one, nothing is read from or written to storage.
   */
  rememberFactorKey?: string;
  /** The factor selected when none is remembered. Defaults to `password`. */
  defaultFactor?: StepUpFactor;
  /**
   * Seconds a lockout lasts when the `rate-limited` refusal names no wait.
   * Defaults to 60.
   */
  lockoutFallbackSeconds?: number;
}

/** What `useStepUpDialog` returns. State and callbacks only; the product draws the dialog. */
export interface StepUpDialogState {
  /** The typed factor the form is asking for. */
  factor: StepUpFactor;
  /** Switches the typed factor. */
  setFactor: (factor: StepUpFactor) => void;
  /**
   * Confirms with `value` under the selected factor: a code is trimmed, a
   * password sent as typed. Resolves true once the gate replays its parked
   * calls, and remembers the factor when a key was given. Resolves false
   * without a request for a blank value or while locked, and false on a
   * refusal, which lands in `error` and `message`.
   */
  submit: (value: string) => Promise<boolean>;
  /**
   * Confirms with a passkey instead. Runs while locked, since the lockout
   * covers codes and passwords. A dismissed prompt resolves false and leaves
   * `error` and `message` null.
   */
  submitPasskey: (signal?: AbortSignal) => Promise<boolean>;
  /**
   * Closes the dialog and rejects the parked calls with a
   * `StepUpCancelledError`, returning the factor to its starting value.
   * Ignored while a submit is in flight. A lockout stays.
   */
  cancel: () => void;
  /** True while a submit is in flight. */
  busy: boolean;
  /**
   * The identity error code of the last failed submit, for the product to map
   * to its own copy, or null. Null with a non-null `message` means a failure
   * the identity contract does not model, such as a network error.
   */
  error: AuthErrorCode | null;
  /** A renderable sentence for the last failed submit, or null. */
  message: string | null;
  /**
   * When the lockout after a `rate-limited` refusal lifts, or null when codes
   * and passwords are accepted. Returns to null on its own once the time
   * passes.
   */
  lockedUntil: Date | null;
}

/** The error half of the dialog's state. */
interface DialogFailure {
  error: AuthErrorCode | null;
  message: string | null;
}

const NO_FAILURE: DialogFailure = { error: null, message: null };

/**
 * Local storage, or null where it is absent or reading the property throws.
 *
 * @returns The storage, or null.
 */
function deviceStorage(): Storage | null {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

/**
 * The factor remembered under `key`, or null when there is no key, nothing
 * valid stored, or storage refuses.
 *
 * @param key - The storage key, or undefined.
 * @returns The remembered factor, or null.
 */
function rememberedFactor(key: string | undefined): StepUpFactor | null {
  if (key === undefined) {
    return null;
  }
  try {
    const stored = deviceStorage()?.getItem(key);
    return stored === 'code' || stored === 'password' ? stored : null;
  } catch {
    return null;
  }
}

/**
 * Remembers `factor` under `key`, ignoring a missing key or storage that
 * refuses.
 *
 * @param key - The storage key, or undefined.
 * @param factor - The factor that just worked.
 */
function rememberFactor(key: string | undefined, factor: StepUpFactor): void {
  if (key === undefined) {
    return;
  }
  try {
    deviceStorage()?.setItem(key, factor);
  } catch {
    return;
  }
}

/**
 * The failure as an identity error code and a sentence. Reuses the mapping
 * `useSignInFlow` applies to a thrown error; a refusal outcome carries both
 * already. A dismissed passkey prompt is no failure.
 *
 * @param failure - The gate's last failure, or null.
 * @returns The code and the sentence.
 */
function describeFailure(failure: StepUpFailure | null): DialogFailure {
  if (failure === null) {
    return NO_FAILURE;
  }
  if (failure instanceof Error) {
    return {
      error: getAuthErrorCode(failure) ?? null,
      message: describeAuthError(failure),
    };
  }
  if (failure.reason === 'cancelled') {
    return NO_FAILURE;
  }
  return { error: failure.code ?? null, message: failure.message };
}

/**
 * The state of a step-up dialog around a gate from `useStepUp()`.
 *
 * @param gate - The reactive step-up gate the dialog confirms for.
 * @param options - The remembered factor key, the default factor and the
 *   lockout fallback.
 * @returns The dialog's state and callbacks.
 *
 * @example
 * ```tsx
 * const gate = useStepUp();
 * const dialog = useStepUpDialog(gate, { rememberFactorKey: 'app.step-up-factor' });
 * ```
 */
export function useStepUpDialog(
  gate: StepUpGate,
  options: StepUpDialogOptions = {}
): StepUpDialogState {
  const {
    rememberFactorKey,
    defaultFactor = 'password',
    lockoutFallbackSeconds = DEFAULT_LOCKOUT_FALLBACK_SECONDS,
  } = options;
  const [factor, setFactorState] = useState<StepUpFactor>(
    () => rememberedFactor(rememberFactorKey) ?? defaultFactor
  );
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);

  const gateRef = useRef(gate);
  gateRef.current = gate;
  const factorRef = useRef(factor);
  factorRef.current = factor;
  const settings = useRef({
    rememberFactorKey,
    defaultFactor,
    lockoutFallbackSeconds,
  });
  settings.current = {
    rememberFactorKey,
    defaultFactor,
    lockoutFallbackSeconds,
  };
  const lockedRef = useRef<number | null>(null);

  const { error: failure } = gate;

  useEffect(() => {
    if (
      failure === null ||
      failure instanceof Error ||
      failure.reason !== 'rate-limited'
    ) {
      return;
    }
    const until =
      Date.now() +
      lockoutSeconds(failure, settings.current.lockoutFallbackSeconds) * 1000;
    lockedRef.current = until;
    setLockedUntil(until);
  }, [failure]);

  useEffect(() => {
    if (lockedUntil === null) {
      return undefined;
    }
    const timer = setTimeout(
      () => {
        lockedRef.current = null;
        setLockedUntil(null);
      },
      Math.max(0, lockedUntil - Date.now())
    );
    return () => clearTimeout(timer);
  }, [lockedUntil]);

  const setFactor = useCallback((next: StepUpFactor): void => {
    factorRef.current = next;
    setFactorState(next);
  }, []);

  const resetFactor = useCallback((): void => {
    const { rememberFactorKey: key, defaultFactor: fallback } =
      settings.current;
    setFactor(rememberedFactor(key) ?? fallback);
  }, [setFactor]);

  const submit = useCallback(
    async (value: string): Promise<boolean> => {
      const selected = factorRef.current;
      if (value.trim() === '') {
        return false;
      }
      if (lockedRef.current !== null && Date.now() < lockedRef.current) {
        return false;
      }
      const ok = await gateRef.current.submit(
        selected === 'code' ? { code: value.trim() } : { password: value }
      );
      if (ok) {
        rememberFactor(settings.current.rememberFactorKey, selected);
        resetFactor();
      }
      return ok;
    },
    [resetFactor]
  );

  const submitPasskey = useCallback(
    async (signal?: AbortSignal): Promise<boolean> => {
      const ok = await gateRef.current.submit(
        signal === undefined ? { passkey: true } : { passkey: true, signal }
      );
      if (ok) {
        resetFactor();
      }
      return ok;
    },
    [resetFactor]
  );

  const cancel = useCallback((): void => {
    if (gateRef.current.pending) {
      return;
    }
    resetFactor();
    gateRef.current.cancel();
  }, [resetFactor]);

  const described = useMemo(() => describeFailure(failure), [failure]);
  const lockedAt = useMemo(
    () => (lockedUntil === null ? null : new Date(lockedUntil)),
    [lockedUntil]
  );

  return useMemo(
    () => ({
      factor,
      setFactor,
      submit,
      submitPasskey,
      cancel,
      busy: gate.pending,
      error: described.error,
      message: described.message,
      lockedUntil: lockedAt,
    }),
    [
      factor,
      setFactor,
      submit,
      submitPasskey,
      cancel,
      gate.pending,
      described,
      lockedAt,
    ]
  );
}
