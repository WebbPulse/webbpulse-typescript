import { act, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import { createAuthContext, useAuth } from './react.js';
import { RequireAuth, RequireGuest } from './react-router.js';
import {
  STUB_ACCESS_TOKEN,
  createAuthWrapper,
  createStubAuthClient,
  stubAuthState,
} from './testing.js';

interface User {
  id: string;
  email_verified: boolean;
}

const USER: User = { id: 'u_1', email_verified: true };

/** Prints where the router landed. */
function Where({ label }: { label: string }): ReactNode {
  return (
    <span data-testid="where">
      {label}:{useLocation().pathname}
    </span>
  );
}

/**
 * Renders both guards over a memory router at a path.
 *
 * @param path - The path to start at.
 * @returns The routes element.
 */
function guardedRoutes(path: string): ReactNode {
  return (
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          element={
            <RequireGuest
              home="/home"
              signInPath="/login"
              identityOrigin="https://id.example.test"
              pageOrigin="https://app.example.test"
              fallback={<span>guest-wait</span>}
            />
          }
        >
          <Route path="/login" element={<Where label="sign-in" />} />
        </Route>
        <Route
          element={
            <RequireAuth
              signInPath="/login"
              fallback={<span>auth-wait</span>}
            />
          }
        >
          <Route path="/home" element={<Where label="home" />} />
        </Route>
      </Routes>
    </MemoryRouter>
  );
}

/**
 * The text of the landing marker.
 *
 * @returns The marker's text.
 */
function where(): string | null {
  return screen.getByTestId('where').textContent;
}

describe('createStubAuthClient with RequireAuth', () => {
  it('renders the page when signed in', () => {
    render(guardedRoutes('/home'), {
      wrapper: createAuthWrapper(createStubAuthClient({ user: USER })),
    });
    expect(where()).toBe('home:/home');
  });

  it('redirects to sign-in when signed out', () => {
    render(guardedRoutes('/home'), {
      wrapper: createAuthWrapper(createStubAuthClient('signed-out')),
    });
    expect(where()).toBe('sign-in:/login');
  });

  it('shows the fallback while the session is loading', () => {
    render(guardedRoutes('/home'), {
      wrapper: createAuthWrapper(createStubAuthClient('loading')),
    });
    expect(screen.getByText('auth-wait')).toBeTruthy();
  });
});

describe('createStubAuthClient with RequireGuest', () => {
  it('renders the sign-in page when signed out', () => {
    render(guardedRoutes('/login'), {
      wrapper: createAuthWrapper(createStubAuthClient('signed-out')),
    });
    expect(where()).toBe('sign-in:/login');
  });

  it('sends a signed-in visitor home', () => {
    render(guardedRoutes('/login'), {
      wrapper: createAuthWrapper(createStubAuthClient({ user: USER })),
    });
    expect(where()).toBe('home:/home');
  });
});

describe('StubAuthClient', () => {
  it('moves between sessions and re-renders the guards', () => {
    const client = createStubAuthClient<User>('signed-out');
    render(guardedRoutes('/login'), { wrapper: createAuthWrapper(client) });
    expect(where()).toBe('sign-in:/login');

    act(() => {
      client.moveTo({ user: USER });
    });

    expect(where()).toBe('home:/home');
  });

  it('patches fields no session names', () => {
    const client = createStubAuthClient<User>('signed-out');
    const challenge = { ticket: 't', factors: ['totp'] };
    client.patch({ pendingMfa: challenge });
    expect(client.getState().pendingMfa).toEqual(challenge);
    expect(client.getState().status).toBe('anonymous');
  });

  it('hands out a token only while signed in', async () => {
    const client = createStubAuthClient({ user: USER });
    expect(client.getAccessToken()).toBe(STUB_ACCESS_TOKEN);
    await expect(client.initialize()).resolves.toEqual(USER);
    await expect(client.refresh()).resolves.toBe(STUB_ACCESS_TOKEN);

    await client.logout();

    expect(client.getState()).toEqual(stubAuthState('signed-out'));
    expect(client.getAccessToken()).toBeNull();
    await expect(client.waitForToken()).resolves.toBeNull();
  });

  it('makes no network request from an unstubbed method', async () => {
    const client = createStubAuthClient('signed-out');
    const failure: unknown = await client
      .listSessions()
      .catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(Error);
    expect(failure instanceof Error ? String(failure.cause) : '').toContain(
      'no network requests'
    );
  });

  it('stops notifying once disposed', () => {
    const client = createStubAuthClient<User>('signed-out');
    const seen: string[] = [];
    client.subscribe((state) => seen.push(state.status));
    client.dispose();
    client.moveTo({ user: USER });
    expect(seen).toEqual([]);
  });
});

describe('stubAuthState', () => {
  it('describes a loading session as unsettled', () => {
    expect(stubAuthState('loading')).toMatchObject({
      status: 'loading',
      settled: false,
      hasAccessToken: false,
    });
  });

  it('describes a signed-in session as settled with a token', () => {
    expect(stubAuthState({ user: USER })).toMatchObject({
      status: 'authenticated',
      settled: true,
      hasAccessToken: true,
      user: USER,
    });
  });
});

describe('createAuthWrapper', () => {
  it('renders a typed provider from createAuthContext', () => {
    const auth = createAuthContext<User>();

    /** Prints the typed user's id. */
    function Who(): ReactNode {
      return <span>{auth.useAuth().user?.id}</span>;
    }

    render(<Who />, {
      wrapper: createAuthWrapper(createStubAuthClient({ user: USER }), {
        provider: auth.AuthProvider,
      }),
    });
    expect(screen.getByText('u_1')).toBeTruthy();
  });

  it('gives the untyped hooks the stub session', () => {
    /** Prints the session status. */
    function Status(): ReactNode {
      return <span>{useAuth().status}</span>;
    }

    render(<Status />, {
      wrapper: createAuthWrapper(createStubAuthClient('signed-out')),
    });
    expect(screen.getByText('anonymous')).toBeTruthy();
  });
});
