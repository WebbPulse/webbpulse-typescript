import { act, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi, type Mock } from 'vitest';

import type { AuthClient, AuthState } from './auth-client.js';
import { createAuthContext } from './react.js';

interface User {
  id: string;
  email: string;
}

const typed = createAuthContext<User>();

const ALICE: User = { id: 'u_1', email: 'alice@example.test' };

/**
 * The smallest client the provider and `useAuth` can run against: the three
 * members `AuthProvider` and `useAuthState` call unconditionally, plus whichever
 * flow the component under test exercises.
 */
function minimalStub(overrides: Record<string, unknown> = {}): {
  client: AuthClient<User>;
  setState: (next: Partial<AuthState<User>>) => void;
  logout: Mock;
} {
  let state: AuthState<User> = {
    status: 'authenticated',
    user: ALICE,
    hasAccessToken: true,
    error: null,
    sessionEnded: null,
    pendingMfa: null,
    retryAt: null,
    signOutUnconfirmed: false,
    settled: true,
  };
  const listeners = new Set<() => void>();
  const logout = vi.fn(() => {
    state = {
      ...state,
      status: 'anonymous',
      user: null,
      hasAccessToken: false,
    };
    for (const listener of listeners) {
      listener();
    }
    return Promise.resolve();
  });

  const stub = {
    initialize: vi.fn(() => Promise.resolve(null)),
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    logout,
    ...overrides,
  };

  return {
    client: stub as unknown as AuthClient<User>,
    setState: (next) => {
      state = { ...state, ...next };
      for (const listener of listeners) {
        listener();
      }
    },
    logout,
  };
}

describe('useAuth lazy method binding', () => {
  it('renders against a stub with only initialize, getState, subscribe and logout', async () => {
    function SignOut(): React.ReactNode {
      const { status, logout } = typed.useAuth();
      return (
        <div>
          <span data-testid="status">{status}</span>
          <button
            type="button"
            onClick={() => {
              void logout();
            }}
          >
            sign out
          </button>
        </div>
      );
    }

    const { client, logout } = minimalStub();

    render(
      <typed.AuthProvider client={client}>
        <SignOut />
      </typed.AuthProvider>
    );

    expect(screen.getByTestId('status').textContent).toBe('authenticated');

    await act(async () => {
      screen.getByRole('button', { name: 'sign out' }).click();
      await Promise.resolve();
    });

    expect(logout).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('anonymous');
    });
  });

  it('exposes every method on the result without reading the missing ones', () => {
    let keys: string[] = [];
    function Inspect(): React.ReactNode {
      keys = Object.keys(typed.useAuth());
      return null;
    }
    const { client } = minimalStub();

    render(
      <typed.AuthProvider client={client}>
        <Inspect />
      </typed.AuthProvider>
    );

    expect(keys).toContain('logout');
    expect(keys).toContain('renamePasskey');
    expect(keys).toContain('getAccessToken');
    expect(keys).toContain('completeMfaWithPasskey');
  });

  it('keeps each method referentially stable across re-renders and state changes', async () => {
    const logouts: unknown[] = [];
    const setUsers: unknown[] = [];
    function Capture(): React.ReactNode {
      const { logout, setUser, status } = typed.useAuth();
      logouts.push(logout);
      setUsers.push(setUser);
      return <span data-testid="status">{status}</span>;
    }
    const { client, setState } = minimalStub({ setUser: vi.fn() });

    const { rerender } = render(
      <typed.AuthProvider client={client}>
        <Capture />
      </typed.AuthProvider>
    );

    rerender(
      <typed.AuthProvider client={client}>
        <Capture />
      </typed.AuthProvider>
    );

    act(() => {
      setState({ status: 'loading' });
    });

    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('loading');
    });

    expect(logouts.length).toBeGreaterThan(2);
    expect(new Set(logouts).size).toBe(1);
    expect(new Set(setUsers).size).toBe(1);
  });

  it('throws naming the method when a missing one is read', () => {
    let read: (() => void) | null = null;
    function ReadMissing(): React.ReactNode {
      const auth = typed.useAuth();
      read = () => {
        void auth.renamePasskey('c_1', 'Laptop');
      };
      return null;
    }
    const { client } = minimalStub();

    render(
      <typed.AuthProvider client={client}>
        <ReadMissing />
      </typed.AuthProvider>
    );

    expect(read).not.toBeNull();
    expect(read).toThrow(
      /useAuth: the auth client does not implement renamePasskey\(\)/
    );
    expect(read).toThrow(/only the methods the component under test calls/);
  });

  it('does not leak a wrapper between two clients', () => {
    const seen: unknown[] = [];
    function Capture(): React.ReactNode {
      seen.push(typed.useAuth().logout);
      return null;
    }
    const first = minimalStub();
    const second = minimalStub();

    const { rerender } = render(
      <typed.AuthProvider client={first.client}>
        <Capture />
      </typed.AuthProvider>
    );
    rerender(
      <typed.AuthProvider client={second.client}>
        <Capture />
      </typed.AuthProvider>
    );

    expect(new Set(seen).size).toBe(2);
  });

  it('calls a bound method with the client as the receiver', async () => {
    const stub = minimalStub();
    function CallLogout(): React.ReactNode {
      const { logout } = typed.useAuth();
      return (
        <button
          type="button"
          onClick={() => {
            void logout();
          }}
        >
          go
        </button>
      );
    }

    render(
      <typed.AuthProvider client={stub.client}>
        <CallLogout />
      </typed.AuthProvider>
    );

    await act(async () => {
      screen.getByRole('button', { name: 'go' }).click();
      await Promise.resolve();
    });

    expect(stub.logout.mock.instances[0]).toBe(stub.client);
  });

  it('forwards completeMfaWithPasskey with the pending ticket', async () => {
    const completeMfaWithPasskey = vi.fn(() =>
      Promise.resolve({
        ok: true,
        kind: 'signed-in',
        user: ALICE,
        expiresIn: 600,
      })
    );
    const stub = minimalStub({ completeMfaWithPasskey });
    stub.setState({
      status: 'anonymous',
      user: null,
      hasAccessToken: false,
      pendingMfa: { ticket: 'tkt', factors: ['totp', 'passkey'] },
    });
    function UsePasskey(): React.ReactNode {
      const { pendingMfa, completeMfaWithPasskey: complete } = typed.useAuth();
      return (
        <button
          type="button"
          onClick={() => {
            if (pendingMfa !== null) {
              void complete({ ticket: pendingMfa.ticket });
            }
          }}
        >
          passkey
        </button>
      );
    }

    render(
      <typed.AuthProvider client={stub.client}>
        <UsePasskey />
      </typed.AuthProvider>
    );

    await act(async () => {
      screen.getByRole('button', { name: 'passkey' }).click();
      await Promise.resolve();
    });

    expect(completeMfaWithPasskey).toHaveBeenCalledWith({ ticket: 'tkt' });
    expect(completeMfaWithPasskey.mock.instances[0]).toBe(stub.client);
  });
});
