import { act, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { describe, expect, expectTypeOf, it, vi, type Mock } from 'vitest';

import { createAuthClient, type AuthClient } from './auth-client.js';
import {
  AuthProvider,
  createAuthContext,
  useAuth,
  useAuthClient,
} from './react.js';
import { stubAccessToken } from './testing-fetch.js';

const A1 = stubAccessToken('user-1', 'a1');
const A2 = stubAccessToken('user-1', 'a2');

interface User {
  id: string;
  email: string;
}

const typed = createAuthContext<User>();

const ALICE: User = { id: 'u_1', email: 'alice@example.test' };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function clientWith(
  responses: (call: number) => Response,
  loadUser: () => Promise<User | null> = () => Promise.resolve(ALICE)
): {
  client: AuthClient<User>;
  fetchMock: Mock;
} {
  let calls = 0;
  const fetchMock = vi.fn(() => {
    const response = responses(calls);
    calls += 1;
    return Promise.resolve(response);
  });
  const client = createAuthClient<User>({
    baseUrl: 'https://api.example.test',
    disableProactiveRefresh: true,
    loadUser,
    clientOptions: {
      fetch: fetchMock,
      retries: 0,
    },
  });
  return { client, fetchMock };
}

/** Renders the auth state as text, so assertions read off the DOM. */
function AuthProbe(): React.ReactNode {
  const { status, user, isAuthenticated, isLoading, isBusy, pendingMfa } =
    typed.useAuth();
  return (
    <div>
      <span data-testid="status">{status}</span>
      <span data-testid="user">{user?.email ?? 'none'}</span>
      <span data-testid="authenticated">{String(isAuthenticated)}</span>
      <span data-testid="loading">{String(isLoading)}</span>
      <span data-testid="busy">{String(isBusy)}</span>
      <span data-testid="pending-mfa">{pendingMfa?.ticket ?? 'none'}</span>
    </div>
  );
}

describe('AuthProvider', () => {
  it('runs the silent refresh on mount and renders the session', async () => {
    const { client } = clientWith(() =>
      jsonResponse({ access_token: A1, expires_in: 600 })
    );

    render(
      <typed.AuthProvider client={client}>
        <AuthProbe />
      </typed.AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('authenticated');
    });
    expect(screen.getByTestId('user').textContent).toBe(ALICE.email);
    expect(screen.getByTestId('authenticated').textContent).toBe('true');
    expect(screen.getByTestId('loading').textContent).toBe('false');
  });

  it('renders anonymous when there is no cookie', async () => {
    const { client } = clientWith(() =>
      jsonResponse(
        {
          success: false,
          status: 401,
          message: 'No session.',
          request_id: 'r',
        },
        401
      )
    );

    render(
      <typed.AuthProvider client={client}>
        <AuthProbe />
      </typed.AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('anonymous');
    });
    expect(screen.getByTestId('authenticated').textContent).toBe('false');
  });

  it('makes one refresh call under StrictMode double mounting', async () => {
    const { client, fetchMock } = clientWith(() =>
      jsonResponse({ access_token: A1, expires_in: 600 })
    );

    render(
      <StrictMode>
        <typed.AuthProvider client={client}>
          <AuthProbe />
        </typed.AuthProvider>
      </StrictMode>
    );

    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('authenticated');
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('skips the silent refresh when asked', () => {
    const { client, fetchMock } = clientWith(() =>
      jsonResponse({ access_token: A1, expires_in: 600 })
    );

    render(
      <typed.AuthProvider client={client} initializeOnMount={false}>
        <AuthProbe />
      </typed.AuthProvider>
    );

    expect(screen.getByTestId('status').textContent).toBe('unknown');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('throws outside a provider', () => {
    function Orphan(): React.ReactNode {
      useAuthClient();
      return null;
    }
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    expect(() => render(<Orphan />)).toThrow(
      /useAuthClient must be used within an AuthProvider/
    );
    consoleError.mockRestore();
  });
});

describe('useAuth', () => {
  it('re-renders on a logout and reports the anonymous state', async () => {
    const { client } = clientWith((call) =>
      call === 0
        ? jsonResponse({ access_token: A1, expires_in: 600 })
        : new Response(null, { status: 204 })
    );

    render(
      <typed.AuthProvider client={client}>
        <AuthProbe />
      </typed.AuthProvider>
    );
    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('authenticated');
    });

    await act(async () => {
      await client.logout();
    });

    expect(screen.getByTestId('status').textContent).toBe('anonymous');
    expect(screen.getByTestId('user').textContent).toBe('none');
  });

  it('exposes setUser, which re-renders with no request', async () => {
    const BOB: User = { id: 'u_1', email: 'bob@example.test' };
    function Renamer(): React.ReactNode {
      const { user, setUser } = typed.useAuth();
      return (
        <div>
          <span data-testid="email">{user?.email ?? 'none'}</span>
          <button
            type="button"
            onClick={() => {
              setUser(BOB);
            }}
          >
            rename
          </button>
        </div>
      );
    }
    const { client, fetchMock } = clientWith(() =>
      jsonResponse({ access_token: A1, expires_in: 600 })
    );

    render(
      <typed.AuthProvider client={client}>
        <Renamer />
      </typed.AuthProvider>
    );
    await waitFor(() => {
      expect(screen.getByTestId('email').textContent).toBe(ALICE.email);
    });
    const callsBefore = fetchMock.mock.calls.length;

    act(() => {
      screen.getByRole('button', { name: 'rename' }).click();
    });

    expect(screen.getByTestId('email').textContent).toBe(BOB.email);
    expect(fetchMock.mock.calls.length).toBe(callsBefore);
  });

  it('exposes reloadUser, which re-renders without rotating the token', async () => {
    const BOB: User = { id: 'u_1', email: 'bob@example.test' };
    let loads = 0;
    const { client, fetchMock } = clientWith(
      () => jsonResponse({ access_token: A1, expires_in: 600 }),
      () => {
        loads += 1;
        return Promise.resolve(loads === 1 ? ALICE : BOB);
      }
    );

    function Reloader(): React.ReactNode {
      const { user, reloadUser } = typed.useAuth();
      return (
        <div>
          <span data-testid="email">{user?.email ?? 'none'}</span>
          <button
            type="button"
            onClick={() => {
              void reloadUser();
            }}
          >
            reload
          </button>
        </div>
      );
    }

    render(
      <typed.AuthProvider client={client}>
        <Reloader />
      </typed.AuthProvider>
    );
    await waitFor(() => {
      expect(screen.getByTestId('email').textContent).toBe(ALICE.email);
    });
    const callsBefore = fetchMock.mock.calls.length;

    act(() => {
      screen.getByRole('button', { name: 'reload' }).click();
    });

    await waitFor(() => {
      expect(screen.getByTestId('email').textContent).toBe(BOB.email);
    });
    expect(fetchMock.mock.calls.length).toBe(callsBefore);
    expect(client.getAccessToken()).toBe(A1);
  });

  it('exposes refreshSession, which rotates the token and re-renders', async () => {
    const BOB: User = { id: 'u_1', email: 'bob@example.test' };
    let loads = 0;
    const { client, fetchMock } = clientWith(
      (call) =>
        jsonResponse({
          access_token: stubAccessToken('user-1', `a${String(call + 1)}`),
          expires_in: 600,
        }),
      () => {
        loads += 1;
        return Promise.resolve(loads === 1 ? ALICE : BOB);
      }
    );

    function Refresher(): React.ReactNode {
      const { user, refreshSession } = typed.useAuth();
      return (
        <div>
          <span data-testid="email">{user?.email ?? 'none'}</span>
          <button
            type="button"
            onClick={() => {
              void refreshSession();
            }}
          >
            refresh
          </button>
        </div>
      );
    }

    render(
      <typed.AuthProvider client={client}>
        <Refresher />
      </typed.AuthProvider>
    );
    await waitFor(() => {
      expect(screen.getByTestId('email').textContent).toBe(ALICE.email);
    });
    const tokenBefore = client.getAccessToken();
    const callsBefore = fetchMock.mock.calls.length;

    act(() => {
      screen.getByRole('button', { name: 'refresh' }).click();
    });

    await waitFor(() => {
      expect(screen.getByTestId('email').textContent).toBe(BOB.email);
    });
    expect(fetchMock.mock.calls.length).toBe(callsBefore + 1);
    expect(client.getAccessToken()).not.toBe(tokenBefore);
  });

  it('keeps its methods stable across state changes', async () => {
    const seen: (() => unknown)[] = [];
    function Capture(): React.ReactNode {
      const { logout } = typed.useAuth();
      seen.push(logout);
      return null;
    }
    const { client } = clientWith(() =>
      jsonResponse({ access_token: A1, expires_in: 600 })
    );

    render(
      <typed.AuthProvider client={client}>
        <Capture />
      </typed.AuthProvider>
    );
    await waitFor(() => {
      expect(seen.length).toBeGreaterThan(1);
    });

    expect(new Set(seen).size).toBe(1);
  });
});

describe('useAuth isLoading and isBusy', () => {
  /**
   * A client whose next response is handed over by the test, so a call can be
   * observed while it is still in flight.
   */
  function deferrableClient(): {
    client: AuthClient<User>;
    resolveNext: (response: Response) => void;
  } {
    let release: ((response: Response) => void) | null = null;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        })
    );
    const client = createAuthClient<User>({
      baseUrl: 'https://api.example.test',
      disableProactiveRefresh: true,
      loadUser: () => Promise.resolve(ALICE),
      clientOptions: { fetch: fetchMock, retries: 0 },
    });
    return {
      client,
      resolveNext: (response) => {
        if (release === null) {
          throw new Error('No request is waiting for a response.');
        }
        release(response);
        release = null;
      },
    };
  }

  it('is loading before the session has ever settled', () => {
    const { client } = clientWith(() =>
      jsonResponse({ access_token: A1, expires_in: 600 })
    );

    render(
      <typed.AuthProvider client={client}>
        <AuthProbe />
      </typed.AuthProvider>
    );

    expect(screen.getByTestId('loading').textContent).toBe('true');
    expect(screen.getByTestId('authenticated').textContent).toBe('false');
  });

  it('is loading before the mount refresh has been started', () => {
    const { client } = clientWith(() =>
      jsonResponse({ access_token: A1, expires_in: 600 })
    );

    render(
      <typed.AuthProvider client={client} initializeOnMount={false}>
        <AuthProbe />
      </typed.AuthProvider>
    );

    expect(screen.getByTestId('status').textContent).toBe('unknown');
    expect(screen.getByTestId('loading').textContent).toBe('true');
    expect(screen.getByTestId('busy').textContent).toBe('false');
  });

  it('keeps a login that answers mfa_required mounted, with the challenge', async () => {
    const { client, resolveNext } = deferrableClient();

    render(
      <typed.AuthProvider client={client}>
        <AuthProbe />
      </typed.AuthProvider>
    );

    await act(async () => {
      resolveNext(
        jsonResponse(
          {
            success: false,
            status: 401,
            message: 'No session.',
            request_id: 'r',
          },
          401
        )
      );
      await client.initialize();
    });
    expect(screen.getByTestId('status').textContent).toBe('anonymous');
    expect(screen.getByTestId('loading').textContent).toBe('false');

    let login: Promise<unknown>;
    act(() => {
      login = client.login({ email: 'a@b.test', password: 'pw' });
    });

    expect(screen.getByTestId('status').textContent).toBe('loading');
    expect(screen.getByTestId('loading').textContent).toBe('false');
    expect(screen.getByTestId('busy').textContent).toBe('true');

    await act(async () => {
      resolveNext(
        jsonResponse({
          mfa_required: true,
          mfa_ticket: 'tkt_1',
          factors: ['totp'],
        })
      );
      await login;
    });

    expect(screen.getByTestId('loading').textContent).toBe('false');
    expect(screen.getByTestId('busy').textContent).toBe('false');
    expect(screen.getByTestId('pending-mfa').textContent).toBe('tkt_1');
  });

  it('reports authenticated after the login succeeds', async () => {
    const { client } = clientWith((call) =>
      call === 0
        ? jsonResponse(
            {
              success: false,
              status: 401,
              message: 'No session.',
              request_id: 'r',
            },
            401
          )
        : jsonResponse({ access_token: A1, expires_in: 600, user: ALICE })
    );

    render(
      <typed.AuthProvider client={client}>
        <AuthProbe />
      </typed.AuthProvider>
    );
    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('anonymous');
    });

    await act(async () => {
      await client.login({ email: 'a@b.test', password: 'pw' });
    });

    expect(screen.getByTestId('authenticated').textContent).toBe('true');
    expect(screen.getByTestId('loading').textContent).toBe('false');
    expect(screen.getByTestId('busy').textContent).toBe('false');
  });

  it('stays authenticated while a call is in flight on a live session', async () => {
    const { client, resolveNext } = deferrableClient();

    render(
      <typed.AuthProvider client={client}>
        <AuthProbe />
      </typed.AuthProvider>
    );

    await act(async () => {
      resolveNext(jsonResponse({ access_token: A1, expires_in: 600 }));
      await client.initialize();
    });
    expect(screen.getByTestId('authenticated').textContent).toBe('true');

    let stepUp: Promise<unknown>;
    act(() => {
      stepUp = client.stepUp({ code: '123456' });
    });

    expect(screen.getByTestId('status').textContent).toBe('loading');
    expect(screen.getByTestId('busy').textContent).toBe('true');
    expect(screen.getByTestId('authenticated').textContent).toBe('true');

    await act(async () => {
      resolveNext(jsonResponse({ access_token: A2, expires_in: 600 }));
      await stepUp;
    });

    expect(screen.getByTestId('authenticated').textContent).toBe('true');
  });

  it('does not claim authenticated while a login from anonymous is in flight', async () => {
    const { client, resolveNext } = deferrableClient();

    render(
      <typed.AuthProvider client={client}>
        <AuthProbe />
      </typed.AuthProvider>
    );

    await act(async () => {
      resolveNext(
        jsonResponse(
          {
            success: false,
            status: 401,
            message: 'No session.',
            request_id: 'r',
          },
          401
        )
      );
      await client.initialize();
    });
    expect(screen.getByTestId('authenticated').textContent).toBe('false');

    let login: Promise<unknown>;
    act(() => {
      login = client.login({ email: 'a@b.test', password: 'pw' });
    });

    expect(screen.getByTestId('busy').textContent).toBe('true');
    expect(screen.getByTestId('authenticated').textContent).toBe('false');

    await act(async () => {
      resolveNext(jsonResponse({ access_token: A1, expires_in: 600 }));
      await login;
    });

    expect(screen.getByTestId('authenticated').textContent).toBe('true');
  });

  it('stays settled through a logout', async () => {
    const { client } = clientWith((call) =>
      call === 0
        ? jsonResponse({ access_token: A1, expires_in: 600 })
        : new Response(null, { status: 204 })
    );

    render(
      <typed.AuthProvider client={client}>
        <AuthProbe />
      </typed.AuthProvider>
    );
    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('authenticated');
    });

    await act(async () => {
      await client.logout();
    });

    expect(screen.getByTestId('status').textContent).toBe('anonymous');
    expect(screen.getByTestId('loading').textContent).toBe('false');
    expect(screen.getByTestId('busy').textContent).toBe('false');
  });
});

describe('createAuthContext', () => {
  it('serves the typed user and the untyped hooks from one provider', async () => {
    const { client } = clientWith(() =>
      jsonResponse({ access_token: A1, expires_in: 600 })
    );
    let typedUser: User | null = null;
    let untypedUser: unknown = null;
    function Probe(): React.ReactNode {
      const auth = typed.useAuth();
      expectTypeOf(auth.user).toEqualTypeOf<User | null>();
      typedUser = auth.user;
      untypedUser = useAuth().user;
      return <span data-testid="email">{auth.user?.email ?? 'none'}</span>;
    }

    render(
      <typed.AuthProvider client={client}>
        <Probe />
      </typed.AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('email').textContent).toBe(ALICE.email);
    });
    expect(typedUser).toEqual(ALICE);
    expect(untypedUser).toEqual(ALICE);
  });

  it('throws from a typed hook under only the untyped provider', () => {
    const { client } = clientWith(() =>
      jsonResponse({ access_token: A1, expires_in: 600 })
    );
    function Probe(): React.ReactNode {
      typed.useAuthClient();
      return null;
    }
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    try {
      expect(() =>
        render(
          <AuthProvider client={client}>
            <Probe />
          </AuthProvider>
        )
      ).toThrow('useAuthClient must be used within an AuthProvider.');
    } finally {
      consoleError.mockRestore();
    }
  });

  it('binds every re-exposed method to the client', async () => {
    const { client } = clientWith(() =>
      jsonResponse({ access_token: A1, expires_in: 600 })
    );
    const names = [
      'login',
      'completeTotp',
      'completeMfaWithPasskey',
      'signInWithPasskey',
      'registerPasskey',
      'listPasskeys',
      'renamePasskey',
      'deletePasskey',
      'listSessions',
      'revokeSession',
      'revokeOtherSessions',
      'requestEmailChange',
      'confirmEmailChange',
      'stepUp',
      'stepUpWithPasskey',
      'authTime',
      'isRecentlyAuthenticated',
      'startOAuth',
      'logout',
      'setUser',
      'reloadUser',
      'refreshSession',
      'getAccessToken',
    ] as const;
    const first: Record<string, unknown> = {};
    const second: Record<string, unknown> = {};
    let token: string | null = null;
    function Probe(): React.ReactNode {
      const auth = typed.useAuth();
      for (const name of names) {
        const target = name in first ? second : first;
        target[name] = auth[name];
      }
      token = auth.getAccessToken();
      return <span data-testid="status">{auth.status}</span>;
    }

    const view = render(
      <typed.AuthProvider client={client}>
        <Probe />
      </typed.AuthProvider>
    );
    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('authenticated');
    });
    view.rerender(
      <typed.AuthProvider client={client}>
        <Probe />
      </typed.AuthProvider>
    );

    for (const name of names) {
      expect(typeof first[name]).toBe('function');
      expect(second[name]).toBe(first[name]);
    }
    expect(token).toBe(client.getAccessToken());
  });
});
