/**
 * The headless sign-in flow: a password first, then whichever second factor
 * the account has, then done. One state machine, so every product honours the
 * account's factor list and recovers from an expired MFA ticket the same way,
 * and keeps its own markup and copy.
 */
import { useCallback, useMemo, useRef, useState } from 'react';

import type { AuthClient, LoginOutcome } from './auth-client.js';
import {
  type AuthErrorCode,
  describeAuthError,
  getAuthErrorCode,
} from './errors.js';
import { PASSKEY_FACTOR, TOTP_FACTOR } from './mfa.js';
import type { PasskeyMfaOutcome } from './passkeys.js';

/**
 * A second factor the flow can finish with: a TOTP code, which also takes a
 * recovery code, or a passkey. The values are the server's factor names.
 */
export type SecondFactor = typeof TOTP_FACTOR | typeof PASSKEY_FACTOR;

/** Every second factor, in the order a form usually offers them. */
const ALL_SECOND_FACTORS: readonly SecondFactor[] = [
  TOTP_FACTOR,
  PASSKEY_FACTOR,
];

/** Where the sign-in flow is. */
export type SignInStage =
  | { kind: 'credentials' }
  | {
      kind: 'second-factor';
      /** The single-use MFA ticket the first leg issued. */
      ticket: string;
      /** The factors the account can finish with. Never empty. */
      factors: readonly SecondFactor[];
    }
  | { kind: 'done' };

/** A second-factor challenge issued outside the flow, to continue it from. */
export interface SecondFactorChallenge {
  /** The single-use MFA ticket. */
  ticket: string;
  /**
   * The factor names the server listed. Null or omitted when the challenge did
   * not list them, as on an OAuth callback, which offers every factor.
   */
  factors?: readonly string[] | null;
}

/** What `useSignInFlow` returns. State and callbacks only; the product draws the form. */
export interface SignInFlow {
  /** The current stage. */
  stage: SignInStage;
  /** True while a submit is in flight. Further submits are ignored until it settles. */
  busy: boolean;
  /**
   * The identity error code of the last failed submit, for the product to map
   * to its own copy, or null. `MFA_TICKET_INVALID` arrives together with a
   * return to the `credentials` stage. Null with a non-null `message` means a
   * failure the identity contract does not model, such as a network error.
   */
  error: AuthErrorCode | null;
  /**
   * A renderable sentence for the last failed submit, preferring the server's
   * own, or null. Set whenever a submit failed, so it is the field to test for
   * "something went wrong".
   */
  message: string | null;
  /**
   * Signs in with a password. Moves to `second-factor` when the account has
   * one, or to `done`. The email is trimmed and the password sent as typed.
   * Ignored outside the `credentials` stage.
   */
  submitPassword(email: string, password: string): Promise<void>;
  /**
   * Answers the second factor with a TOTP code or a recovery code; the server
   * tells them apart. Ignored outside the `second-factor` stage.
   */
  submitCode(code: string): Promise<void>;
  /**
   * Answers the second factor with a passkey. A dismissed prompt leaves the
   * stage as it was with no error, so the person can retry or use a code.
   * Ignored outside the `second-factor` stage.
   */
  submitPasskey(): Promise<void>;
  /**
   * Continues from a challenge another sign-in path issued, such as a
   * passwordless passkey or an OAuth callback that answered `mfa-required`.
   */
  beginSecondFactor(challenge: SecondFactorChallenge): void;
  /**
   * Returns to the `credentials` stage and clears the error. An answer still in
   * flight is dropped when it lands.
   */
  restart(): void;
}

/** Options for `useSignInFlow`. */
export interface SignInFlowOptions<TUser> {
  /**
   * Called once the flow reaches `done`, with the signed-in user when the
   * client has one. Read through a ref, so it need not be memoised. A rejection
   * propagates out of the submit that reached `done`.
   */
  onDone?: (user: TUser | null) => void | Promise<void>;
}

/** The parts of the auth client the flow drives. */
export type SignInFlowClient<TUser> = Pick<
  AuthClient<TUser>,
  'login' | 'completeTotp' | 'completeMfaWithPasskey' | 'getState'
>;

/**
 * Keeps the factors the flow knows from a server list. A missing list, or one
 * naming none the flow knows, offers every factor rather than strand the
 * person on a stage with nothing to answer.
 *
 * @param listed - The factor names the server listed, or null.
 * @returns The second factors to offer. Never empty.
 */
function secondFactorsOf(
  listed: readonly string[] | null | undefined
): readonly SecondFactor[] {
  if (listed === null || listed === undefined) {
    return ALL_SECOND_FACTORS;
  }
  const known = ALL_SECOND_FACTORS.filter((factor) => listed.includes(factor));
  return known.length === 0 ? ALL_SECOND_FACTORS : known;
}

/** The error half of the flow's state. */
interface FlowFailure {
  error: AuthErrorCode | null;
  message: string | null;
}

const NO_FAILURE: FlowFailure = { error: null, message: null };

/**
 * The sign-in state machine bound to a client. `useSignInFlow` in the React
 * entry point supplies the client from context.
 *
 * @param client - The auth client to sign in through.
 * @param options - The completion callback.
 * @returns The flow's state and callbacks.
 */
export function useSignInFlowFor<TUser>(
  client: SignInFlowClient<TUser>,
  options: SignInFlowOptions<TUser> = {}
): SignInFlow {
  const [stage, setStage] = useState<SignInStage>({ kind: 'credentials' });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<FlowFailure>(NO_FAILURE);

  const stageRef = useRef(stage);
  stageRef.current = stage;
  const busyRef = useRef(false);
  const attempt = useRef(0);
  const onDone = useRef(options.onDone);
  onDone.current = options.onDone;

  const moveTo = useCallback((next: SignInStage): void => {
    stageRef.current = next;
    setStage(next);
  }, []);

  const run = useCallback(
    async (
      work: (isCurrent: () => boolean) => Promise<void>
    ): Promise<void> => {
      if (busyRef.current) return;
      attempt.current += 1;
      const mine = attempt.current;
      const isCurrent = (): boolean => attempt.current === mine;
      busyRef.current = true;
      setBusy(true);
      setFailure(NO_FAILURE);
      try {
        await work(isCurrent);
      } finally {
        if (isCurrent()) {
          busyRef.current = false;
          setBusy(false);
        }
      }
    },
    []
  );

  const settle = useCallback(
    async (outcome: LoginOutcome<TUser>): Promise<void> => {
      if (outcome.mfaRequired) {
        moveTo({
          kind: 'second-factor',
          ticket: outcome.ticket,
          factors: secondFactorsOf(outcome.factors),
        });
        return;
      }
      moveTo({ kind: 'done' });
      await onDone.current?.(outcome.user);
    },
    [moveTo]
  );

  const fail = useCallback(
    (thrown: unknown): void => {
      const error = getAuthErrorCode(thrown) ?? null;
      if (error === 'MFA_TICKET_INVALID') {
        moveTo({ kind: 'credentials' });
      }
      setFailure({ error, message: describeAuthError(thrown) });
    },
    [moveTo]
  );

  const submitPassword = useCallback(
    (email: string, password: string): Promise<void> =>
      run(async (isCurrent) => {
        if (stageRef.current.kind !== 'credentials') return;
        let outcome: LoginOutcome<TUser>;
        try {
          outcome = await client.login({ email: email.trim(), password });
        } catch (thrown) {
          if (isCurrent()) fail(thrown);
          return;
        }
        if (isCurrent()) await settle(outcome);
      }),
    [client, fail, run, settle]
  );

  const submitCode = useCallback(
    (code: string): Promise<void> =>
      run(async (isCurrent) => {
        const current = stageRef.current;
        if (current.kind !== 'second-factor') return;
        let outcome: LoginOutcome<TUser>;
        try {
          outcome = await client.completeTotp({
            ticket: current.ticket,
            code: code.trim(),
          });
        } catch (thrown) {
          if (isCurrent()) fail(thrown);
          return;
        }
        if (isCurrent()) await settle(outcome);
      }),
    [client, fail, run, settle]
  );

  const submitPasskey = useCallback(
    (): Promise<void> =>
      run(async (isCurrent) => {
        const current = stageRef.current;
        if (current.kind !== 'second-factor') return;
        let outcome: PasskeyMfaOutcome;
        try {
          outcome = await client.completeMfaWithPasskey({
            ticket: current.ticket,
          });
        } catch (thrown) {
          if (isCurrent()) fail(thrown);
          return;
        }
        if (!isCurrent()) return;
        if (outcome.ok) {
          moveTo({ kind: 'done' });
          await onDone.current?.(client.getState().user);
          return;
        }
        if (outcome.reason === 'cancelled') return;
        if (outcome.reason === 'ticket-invalid') {
          moveTo({ kind: 'credentials' });
          setFailure({
            error: outcome.code ?? 'MFA_TICKET_INVALID',
            message: outcome.message,
          });
          return;
        }
        setFailure({ error: outcome.code ?? null, message: outcome.message });
      }),
    [client, fail, moveTo, run]
  );

  const beginSecondFactor = useCallback(
    (challenge: SecondFactorChallenge): void => {
      attempt.current += 1;
      busyRef.current = false;
      setBusy(false);
      setFailure(NO_FAILURE);
      moveTo({
        kind: 'second-factor',
        ticket: challenge.ticket,
        factors: secondFactorsOf(challenge.factors),
      });
    },
    [moveTo]
  );

  const restart = useCallback((): void => {
    attempt.current += 1;
    busyRef.current = false;
    setBusy(false);
    setFailure(NO_FAILURE);
    moveTo({ kind: 'credentials' });
  }, [moveTo]);

  return useMemo(
    () => ({
      stage,
      busy,
      error: failure.error,
      message: failure.message,
      submitPassword,
      submitCode,
      submitPasskey,
      beginSecondFactor,
      restart,
    }),
    [
      stage,
      busy,
      failure,
      submitPassword,
      submitCode,
      submitPasskey,
      beginSecondFactor,
      restart,
    ]
  );
}
