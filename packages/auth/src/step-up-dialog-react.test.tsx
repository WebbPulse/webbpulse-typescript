import { ApiError, StepUpRequiredError } from '@webbpulse/api-client';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from 'vitest';

import type { AuthState } from './auth-client.js';
import { StepUpCancelledError } from './errors.js';
import {
  AuthProvider,
  useStepUp,
  useStepUpDialog,
  type AnyAuthClient,
  type StepUpDialogOptions,
} from './react.js';

const STATE: AuthState<{ id: string }> = {
  status: 'authenticated',
  user: { id: 'u_1' },
  hasAccessToken: true,
  error: null,
  sessionEnded: null,
  pendingMfa: null,
  retryAt: null,
  signOutUnconfirmed: false,
  settled: true,
};

const FACTOR_KEY = 'test.step-up-factor';

const SUCCEEDED = { ok: true, expiresIn: 600 };

/** A step-up refusal as the transport classifies it. */
function challenge(): StepUpRequiredError {
  return new StepUpRequiredError({
    status: 401,
    statusText: 'Unauthorized',
    url: 'https://api.example.test/workspaces/1',
    method: 'DELETE',
    body: {
      success: false,
      status: 401,
      message: 'Recent authentication required.',
      error_code: 'STEP_UP_REQUIRED',
    },
    maxAge: 300,
  });
}

/** A step-up refusal outcome with `reason`. */
function refusal(reason: string, extra: Record<string, unknown> = {}) {
  return {
    ok: false,
    reason,
    code: undefined,
    message: `refused: ${reason}`,
    ...extra,
  };
}

interface StubClient {
  client: AnyAuthClient;
  stepUp: Mock;
  stepUpWithPasskey: Mock;
}

/** A client whose step-up calls settle with `outcome` unless a test says otherwise. */
function stubClient(outcome: unknown = SUCCEEDED): StubClient {
  const stepUp = vi.fn(() => Promise.resolve(outcome));
  const stepUpWithPasskey = vi.fn(() => Promise.resolve(outcome));
  const client = {
    initialize: vi.fn(() => Promise.resolve(null)),
    getState: () => STATE,
    subscribe: () => () => undefined,
    stepUp,
    stepUpWithPasskey,
  } as unknown as AnyAuthClient;
  return { client, stepUp, stepUpWithPasskey };
}

/** Renders the gate and the dialog over it, under a provider for `client`. */
function renderDialog(client: AnyAuthClient, options?: StepUpDialogOptions) {
  return renderHook(
    () => {
      const gate = useStepUp();
      const dialog = useStepUpDialog(gate, options);
      return { gate, dialog };
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <AuthProvider client={client} initializeOnMount={false}>
          {children}
        </AuthProvider>
      ),
    }
  );
}

type Rendered = ReturnType<typeof renderDialog>['result'];

/** The caller of a parked write. */
interface Parked {
  call: Promise<string>;
}

/** Parks one gated write and waits for the gate to open. */
async function park(result: Rendered): Promise<Parked> {
  const write = vi
    .fn<(id: string) => Promise<string>>()
    .mockRejectedValueOnce(challenge())
    .mockResolvedValue('deleted');
  let call!: Promise<string>;
  act(() => {
    call = result.current.gate.withStepUp(write)('ws_1');
  });
  call.catch(() => undefined);
  await waitFor(() => {
    expect(result.current.gate.open).toBe(true);
  });
  return { call };
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useStepUpDialog', () => {
  it('starts on the default factor with no error or lockout', () => {
    const { client } = stubClient();
    const { result } = renderDialog(client);

    expect(result.current.dialog).toMatchObject({
      factor: 'password',
      busy: false,
      error: null,
      message: null,
      lockedUntil: null,
    });
  });

  it('switches factors and submits the value under the selected one', async () => {
    const { client, stepUp } = stubClient(refusal('invalid-password'));
    const { result } = renderDialog(client);
    await park(result);

    await act(async () => {
      await result.current.dialog.submit(' hunter2 ');
    });
    expect(stepUp).toHaveBeenLastCalledWith({ password: ' hunter2 ' });

    act(() => {
      result.current.dialog.setFactor('code');
    });
    expect(result.current.dialog.factor).toBe('code');

    await act(async () => {
      await result.current.dialog.submit(' 123456 ');
    });
    expect(stepUp).toHaveBeenLastCalledWith({ code: '123456' });
  });

  it('starts on the given default factor', () => {
    const { client } = stubClient();
    const { result } = renderDialog(client, { defaultFactor: 'code' });

    expect(result.current.dialog.factor).toBe('code');
  });

  it('remembers the factor that worked and restores it on the next mount', async () => {
    const { client } = stubClient();
    const first = renderDialog(client, { rememberFactorKey: FACTOR_KEY });
    const { call } = await park(first.result);
    act(() => {
      first.result.current.dialog.setFactor('code');
    });

    await act(async () => {
      await first.result.current.dialog.submit('123456');
    });
    await expect(call).resolves.toBe('deleted');
    expect(localStorage.getItem(FACTOR_KEY)).toBe('code');
    first.unmount();

    const second = renderDialog(client, { rememberFactorKey: FACTOR_KEY });
    expect(second.result.current.dialog.factor).toBe('code');
  });

  it('ignores a stored value that is not a factor', () => {
    localStorage.setItem(FACTOR_KEY, 'passkey');
    const { client } = stubClient();
    const { result } = renderDialog(client, { rememberFactorKey: FACTOR_KEY });

    expect(result.current.dialog.factor).toBe('password');
  });

  it('touches no storage without a key', async () => {
    const getItem = vi.spyOn(Storage.prototype, 'getItem');
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const { client } = stubClient();
    const { result } = renderDialog(client);
    await park(result);

    await act(async () => {
      await result.current.dialog.submit('hunter2');
    });

    expect(getItem).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
  });

  it('does not remember a factor that was refused', async () => {
    const { client } = stubClient(refusal('invalid-code'));
    const { result } = renderDialog(client, { rememberFactorKey: FACTOR_KEY });
    await park(result);
    act(() => {
      result.current.dialog.setFactor('code');
    });

    await act(async () => {
      await result.current.dialog.submit('000000');
    });

    expect(localStorage.getItem(FACTOR_KEY)).toBeNull();
  });

  it('resolves the gate and replays the parked call on success', async () => {
    const { client, stepUp } = stubClient();
    const { result } = renderDialog(client);
    const { call } = await park(result);

    let ok = false;
    await act(async () => {
      ok = await result.current.dialog.submit('hunter2');
    });

    expect(ok).toBe(true);
    await expect(call).resolves.toBe('deleted');
    expect(stepUp).toHaveBeenCalledWith({ password: 'hunter2' });
    expect(result.current.gate.open).toBe(false);
    expect(result.current.dialog.error).toBeNull();
  });

  it('confirms with a passkey', async () => {
    const { client, stepUpWithPasskey } = stubClient();
    const { result } = renderDialog(client);
    const { call } = await park(result);

    let ok = false;
    await act(async () => {
      ok = await result.current.dialog.submitPasskey();
    });

    expect(ok).toBe(true);
    await expect(call).resolves.toBe('deleted');
    expect(stepUpWithPasskey).toHaveBeenCalledWith({});
  });

  it('resolves false without a request for a blank value', async () => {
    const { client, stepUp } = stubClient();
    const { result } = renderDialog(client);
    await park(result);

    let ok = true;
    await act(async () => {
      ok = await result.current.dialog.submit('   ');
    });

    expect(ok).toBe(false);
    expect(stepUp).not.toHaveBeenCalled();
  });

  it('surfaces a wrong code as its AuthErrorCode and message', async () => {
    const { client } = stubClient(
      refusal('invalid-code', {
        code: 'INVALID_MFA_CODE',
        message: 'That code is not valid.',
      })
    );
    const { result } = renderDialog(client, { defaultFactor: 'code' });
    await park(result);

    let ok = true;
    await act(async () => {
      ok = await result.current.dialog.submit('000000');
    });

    expect(ok).toBe(false);
    expect(result.current.gate.open).toBe(true);
    expect(result.current.dialog.error).toBe('INVALID_MFA_CODE');
    expect(result.current.dialog.message).toBe('That code is not valid.');
  });

  it('maps a thrown identity error the way useSignInFlow does', async () => {
    const { client, stepUp } = stubClient();
    stepUp.mockRejectedValueOnce(
      new ApiError({
        status: 401,
        statusText: 'Unauthorized',
        url: 'https://api.example.test/api/auth/step-up',
        method: 'POST',
        body: {
          success: false,
          status: 401,
          message: 'Your session was revoked.',
          error_code: 'SESSION_REVOKED',
        },
      })
    );
    const { result } = renderDialog(client);
    await park(result);

    await act(async () => {
      await result.current.dialog.submit('hunter2');
    });

    expect(result.current.dialog.error).toBe('SESSION_REVOKED');
    expect(result.current.dialog.message).toBe('Your session was revoked.');
  });

  it('gives a message and no code for a failure outside the contract', async () => {
    const { client, stepUp } = stubClient();
    stepUp.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const { result } = renderDialog(client);
    await park(result);

    await act(async () => {
      await result.current.dialog.submit('hunter2');
    });

    expect(result.current.dialog.error).toBeNull();
    expect(result.current.dialog.message).toBe('Failed to fetch');
  });

  it('leaves no error for a dismissed passkey prompt', async () => {
    const { client } = stubClient(refusal('cancelled'));
    const { result } = renderDialog(client);
    await park(result);

    let ok = true;
    await act(async () => {
      ok = await result.current.dialog.submitPasskey();
    });

    expect(ok).toBe(false);
    expect(result.current.gate.open).toBe(true);
    expect(result.current.dialog.error).toBeNull();
    expect(result.current.dialog.message).toBeNull();
  });

  it('sets lockedUntil on a rate-limited refusal and holds typed submits until then', async () => {
    const { client, stepUp, stepUpWithPasskey } = stubClient(
      refusal('rate-limited', { retryAfter: 90, code: 'RATE_LIMITED' })
    );
    const { result } = renderDialog(client, { defaultFactor: 'code' });
    await park(result);
    vi.useFakeTimers();
    const start = Date.now();

    await act(async () => {
      await result.current.dialog.submit('000000');
    });

    expect(result.current.dialog.lockedUntil?.getTime()).toBe(start + 90_000);
    expect(result.current.dialog.error).toBe('RATE_LIMITED');

    let blocked = true;
    await act(async () => {
      blocked = await result.current.dialog.submit('123456');
    });
    expect(blocked).toBe(false);
    expect(stepUp).toHaveBeenCalledTimes(1);

    await act(async () => {
      await result.current.dialog.submitPasskey();
    });
    expect(stepUpWithPasskey).toHaveBeenCalledTimes(1);

    act(() => {
      vi.advanceTimersByTime(90_000);
    });
    expect(result.current.dialog.lockedUntil).toBeNull();

    await act(async () => {
      await result.current.dialog.submit('123456');
    });
    expect(stepUp).toHaveBeenCalledTimes(2);
  });

  it('uses the fallback wait when the lockout names none', async () => {
    const { client } = stubClient(
      refusal('rate-limited', { retryAfter: undefined })
    );
    const { result } = renderDialog(client, { lockoutFallbackSeconds: 120 });
    await park(result);
    vi.useFakeTimers();
    const start = Date.now();

    await act(async () => {
      await result.current.dialog.submit('hunter2');
    });

    expect(result.current.dialog.lockedUntil?.getTime()).toBe(start + 120_000);
  });

  it('cancels the parked call and returns to the starting factor', async () => {
    const { client } = stubClient();
    const { result } = renderDialog(client);
    const { call } = await park(result);
    act(() => {
      result.current.dialog.setFactor('code');
    });

    act(() => {
      result.current.dialog.cancel();
    });

    await expect(call).rejects.toBeInstanceOf(StepUpCancelledError);
    expect(result.current.gate.open).toBe(false);
    expect(result.current.dialog.factor).toBe('password');
  });

  it('ignores a cancel while a submit is in flight', async () => {
    let settle!: (outcome: unknown) => void;
    const { client, stepUp } = stubClient();
    stepUp.mockReturnValueOnce(
      new Promise((resolve) => {
        settle = resolve;
      })
    );
    const { result } = renderDialog(client);
    const { call } = await park(result);

    let submitted!: Promise<boolean>;
    act(() => {
      submitted = result.current.dialog.submit('hunter2');
    });
    await waitFor(() => {
      expect(result.current.dialog.busy).toBe(true);
    });

    act(() => {
      result.current.dialog.cancel();
    });
    expect(result.current.gate.open).toBe(true);

    await act(async () => {
      settle(SUCCEEDED);
      await submitted;
    });
    await expect(call).resolves.toBe('deleted');
  });
});
