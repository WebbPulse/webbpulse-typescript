import { act, render, screen } from '@testing-library/react';
import { StrictMode, type ReactNode } from 'react';
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  type InitialEntry,
} from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import type { AuthState } from './auth-client.js';
import { AuthProvider, type AnyAuthClient } from './react.js';
import {
  RequireAuth,
  RequireGuest,
  identityHandOff,
  resolveReturnPath,
  useIdentityHandOff,
  type IdentityHandOffOptions,
  useRequireAuth,
  useRequireGuest,
  type GuardDecision,
  type RequireAuthOptions,
  type RequireGuestOptions,
} from './react-router.js';

const PAGE_ORIGIN = 'https://app.example.test';
const IDENTITY_ORIGIN = 'https://id.example.test';
const AUTHORIZE_PATH = '/api/auth/authorize';
const DEVICE_PATH = '/api/auth/device';

const SIGNED_IN: Partial<AuthState<unknown>> = {
  status: 'authenticated',
  hasAccessToken: true,
  settled: true,
  user: { id: 'u_1', email_verified: true },
};

const SIGNED_OUT: Partial<AuthState<unknown>> = {
  status: 'anonymous',
  hasAccessToken: false,
  settled: true,
  user: null,
};

/** A stub client whose state a test moves by hand, notifying subscribers. */
function stubClient(initial: Partial<AuthState<unknown>>): {
  client: AnyAuthClient;
  move: (next: Partial<AuthState<unknown>>) => void;
} {
  let state: AuthState<unknown> = {
    status: 'unknown',
    user: null,
    hasAccessToken: false,
    error: null,
    sessionEnded: null,
    pendingMfa: null,
    retryAt: null,
    signOutUnconfirmed: false,
    settled: false,
    ...initial,
  };
  const listeners = new Set<() => void>();
  const client = {
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as unknown as AnyAuthClient;
  const move = (next: Partial<AuthState<unknown>>): void => {
    state = { ...state, ...next };
    act(() => {
      for (const listener of listeners) {
        listener();
      }
    });
  };
  return { client, move };
}

/** Prints where the router is, so assertions read the landing off the DOM. */
function Where({ label }: { label: string }): ReactNode {
  const location = useLocation();
  return (
    <span data-testid="where">
      {label}:{location.pathname}
      {location.search}
      {location.hash}
    </span>
  );
}

/** Prints the `state.from` the sign-in page was handed. */
function SignInPage(): ReactNode {
  const location = useLocation();
  return (
    <>
      <Where label="sign-in" />
      <span data-testid="state">{JSON.stringify(location.state)}</span>
    </>
  );
}

const GUEST: RequireGuestOptions = {
  home: '/home',
  signInPath: '/login',
  handOffPaths: [AUTHORIZE_PATH, DEVICE_PATH],
  identityOrigin: IDENTITY_ORIGIN,
  pageOrigin: PAGE_ORIGIN,
};

/** The application's routes, with both guards wrapping nested routes. */
function App({
  auth = {},
  guest = {},
  onHandOff,
}: {
  auth?: Partial<RequireAuthOptions>;
  guest?: Partial<RequireGuestOptions>;
  onHandOff?: (url: string) => void;
}): ReactNode {
  return (
    <Routes>
      <Route
        element={
          <RequireGuest
            {...GUEST}
            {...guest}
            fallback={<span>guest-wait</span>}
            {...(onHandOff === undefined ? {} : { onHandOff })}
          />
        }
      >
        <Route path="/login" element={<SignInPage />} />
      </Route>
      <Route
        element={
          <RequireAuth
            signInPath="/login"
            {...auth}
            fallback={<span>auth-wait</span>}
            unverified={<span>verify-your-email</span>}
          />
        }
      >
        <Route path="/home" element={<Where label="home" />} />
        <Route path="/projects/:id" element={<Where label="project" />} />
      </Route>
    </Routes>
  );
}

function renderApp(
  client: AnyAuthClient,
  entry: InitialEntry,
  props: Parameters<typeof App>[0] = {}
): void {
  render(
    <StrictMode>
      <AuthProvider client={client} initializeOnMount={false}>
        <MemoryRouter initialEntries={[entry]}>
          <App {...props} />
        </MemoryRouter>
      </AuthProvider>
    </StrictMode>
  );
}

function where(): string | null {
  return screen.getByTestId('where').textContent;
}

describe('RequireAuth', () => {
  it('shows the fallback until the session settles', () => {
    const { client } = stubClient({});
    renderApp(client, '/projects/42');
    expect(screen.getByText('auth-wait')).toBeTruthy();
  });

  it('carries a deep link through sign-in in state.from', () => {
    const { client, move } = stubClient(SIGNED_OUT);
    renderApp(client, '/projects/42?tab=runs#latest');

    expect(where()).toBe('sign-in:/login');
    expect(JSON.parse(screen.getByTestId('state').textContent ?? '')).toEqual({
      from: { pathname: '/projects/42', search: '?tab=runs', hash: '#latest' },
    });

    move(SIGNED_IN);

    expect(where()).toBe('project:/projects/42?tab=runs#latest');
  });

  it('carries a deep link through sign-in in ?returnTo= when asked', () => {
    const { client, move } = stubClient(SIGNED_OUT);
    renderApp(client, '/projects/42?tab=runs', {
      auth: { returnVia: 'query' },
    });

    expect(where()).toBe(
      'sign-in:/login?returnTo=%2Fprojects%2F42%3Ftab%3Druns'
    );

    move(SIGNED_IN);

    expect(where()).toBe('project:/projects/42?tab=runs');
  });

  it('chooses the carrier per location', () => {
    const { client } = stubClient(SIGNED_OUT);
    const returnVia = vi.fn((location: { pathname: string }) =>
      location.pathname.startsWith('/projects') ? 'query' : 'state'
    );
    renderApp(client, '/projects/7', { auth: { returnVia } });

    expect(where()).toBe('sign-in:/login?returnTo=%2Fprojects%2F7');
    expect(returnVia).toHaveBeenCalledWith({
      pathname: '/projects/7',
      search: '',
      hash: '',
    });
  });

  it('renders the route for a signed-in user', () => {
    const { client } = stubClient(SIGNED_IN);
    renderApp(client, '/projects/42');
    expect(where()).toBe('project:/projects/42');
  });

  it('shows the unverified screen when the email is unverified', () => {
    const { client } = stubClient({
      ...SIGNED_IN,
      user: { id: 'u_2', email_verified: false },
    });
    renderApp(client, '/projects/42', { auth: { requireVerifiedEmail: true } });
    expect(screen.getByText('verify-your-email')).toBeTruthy();
  });

  it('renders the route for an unverified user when not asked to gate', () => {
    const { client } = stubClient({
      ...SIGNED_IN,
      user: { id: 'u_2', email_verified: false },
    });
    renderApp(client, '/projects/42');
    expect(where()).toBe('project:/projects/42');
  });

  it('renders children in place of the nested route', () => {
    const { client } = stubClient(SIGNED_IN);
    render(
      <AuthProvider client={client} initializeOnMount={false}>
        <MemoryRouter>
          <RequireAuth signInPath="/login" fallback={null}>
            <span>child</span>
          </RequireAuth>
        </MemoryRouter>
      </AuthProvider>
    );
    expect(screen.getByText('child')).toBeTruthy();
  });

  it('keeps the route mounted while a later token call is in flight', () => {
    const { client, move } = stubClient(SIGNED_IN);
    renderApp(client, '/projects/42');
    move({ status: 'loading' });
    expect(where()).toBe('project:/projects/42');
  });
});

describe('RequireGuest', () => {
  it('shows the fallback until the session settles', () => {
    const { client } = stubClient({});
    renderApp(client, '/login');
    expect(screen.getByText('guest-wait')).toBeTruthy();
  });

  it('sends a signed-in visitor home when nothing names a return', () => {
    const { client } = stubClient(SIGNED_IN);
    renderApp(client, '/login');
    expect(where()).toBe('home:/home');
  });

  it('honours a same-origin ?returnTo=', () => {
    const { client } = stubClient(SIGNED_IN);
    renderApp(client, '/login?returnTo=%2Fprojects%2F9%3Ftab%3Dlogs');
    expect(where()).toBe('project:/projects/9?tab=logs');
  });

  it('honours state.from', () => {
    const { client } = stubClient(SIGNED_IN);
    renderApp(client, {
      pathname: '/login',
      state: { from: { pathname: '/projects/3', search: '?x=1' } },
    });
    expect(where()).toBe('project:/projects/3?x=1');
  });

  it.each([
    'https://evil.example.test/projects/1',
    '//evil.example.test/projects/1',
    '/\\evil.example.test',
    'javascript:alert(1)',
    '%2F%2Fevil.example.test',
  ])('rejects the off-origin returnTo %s', (returnTo) => {
    const { client } = stubClient(SIGNED_IN);
    renderApp(client, `/login?returnTo=${encodeURIComponent(returnTo)}`);
    expect(where()).toBe('home:/home');
  });

  it('rejects an off-origin state.from', () => {
    const { client } = stubClient(SIGNED_IN);
    renderApp(client, {
      pathname: '/login',
      state: { from: { pathname: '//evil.example.test/x' } },
    });
    expect(where()).toBe('home:/home');
  });

  it('never returns to the sign-in page itself', () => {
    const { client } = stubClient(SIGNED_IN);
    renderApp(client, '/login?returnTo=%2Flogin');
    expect(where()).toBe('home:/home');
  });

  it('hands a signed-in visitor back to an allowed identity URL', () => {
    const { client } = stubClient(SIGNED_IN);
    const onHandOff = vi.fn();
    const url = `${IDENTITY_ORIGIN}${AUTHORIZE_PATH}?client_id=c1&state=s1`;
    renderApp(client, `/login?returnTo=${encodeURIComponent(url)}`, {
      onHandOff,
    });

    expect(screen.getByText('guest-wait')).toBeTruthy();
    expect(onHandOff).toHaveBeenCalledTimes(1);
    expect(onHandOff).toHaveBeenCalledWith(url);
  });

  it('matches any of the hand-off paths', () => {
    const { client } = stubClient(SIGNED_IN);
    const onHandOff = vi.fn();
    const url = `${IDENTITY_ORIGIN}${DEVICE_PATH}?user_code=ABCD`;
    renderApp(client, `/login?returnTo=${encodeURIComponent(url)}`, {
      onHandOff,
    });
    expect(onHandOff).toHaveBeenCalledWith(url);
  });

  it.each([
    `https://evil.example.test${AUTHORIZE_PATH}`,
    `${IDENTITY_ORIGIN}/api/auth/other`,
    `${IDENTITY_ORIGIN}${AUTHORIZE_PATH}#frag`,
  ])('refuses the hand-off URL %s and goes home', (url) => {
    const { client } = stubClient(SIGNED_IN);
    const onHandOff = vi.fn();
    renderApp(client, `/login?returnTo=${encodeURIComponent(url)}`, {
      onHandOff,
    });
    expect(onHandOff).not.toHaveBeenCalled();
    expect(where()).toBe('home:/home');
  });

  it('keeps the form up for prompt=login', () => {
    const { client } = stubClient(SIGNED_IN);
    const onHandOff = vi.fn();
    const url = `${IDENTITY_ORIGIN}${AUTHORIZE_PATH}?client_id=c1`;
    renderApp(
      client,
      `/login?returnTo=${encodeURIComponent(url)}&prompt=login`,
      { onHandOff }
    );

    expect(where()).toBe(
      `sign-in:/login?returnTo=${encodeURIComponent(url)}&prompt=login`
    );
    expect(onHandOff).not.toHaveBeenCalled();
  });

  it('keeps the form mounted while a sign-in is in flight', () => {
    const { client, move } = stubClient(SIGNED_OUT);
    renderApp(client, '/login');
    move({ status: 'loading', hasAccessToken: true });
    expect(where()).toBe('sign-in:/login');
    move(SIGNED_IN);
    expect(where()).toBe('home:/home');
  });

  it('hands off with location.assign by default', () => {
    const { client } = stubClient(SIGNED_IN);
    const assign = vi.fn();
    const url = `${PAGE_ORIGIN}${AUTHORIZE_PATH}?client_id=c1`;
    vi.stubGlobal('location', { origin: PAGE_ORIGIN, assign });
    try {
      render(
        <AuthProvider client={client} initializeOnMount={false}>
          <MemoryRouter
            initialEntries={[`/login?returnTo=${encodeURIComponent(url)}`]}
          >
            <RequireGuest
              home="/home"
              signInPath="/login"
              handOffPaths={[AUTHORIZE_PATH]}
              identityOrigin=""
              fallback={<span>leaving</span>}
            />
          </MemoryRouter>
        </AuthProvider>
      );
      expect(screen.getByText('leaving')).toBeTruthy();
      expect(assign).toHaveBeenCalledWith(url);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('the guard hooks', () => {
  /** Prints a decision as JSON. */
  function Decision({ decide }: { decide: () => GuardDecision }): ReactNode {
    return <span data-testid="decision">{JSON.stringify(decide())}</span>;
  }

  function decisionFor(
    state: Partial<AuthState<unknown>>,
    entry: InitialEntry,
    decide: () => GuardDecision
  ): unknown {
    const { client } = stubClient(state);
    render(
      <AuthProvider client={client} initializeOnMount={false}>
        <MemoryRouter initialEntries={[entry]}>
          <Decision decide={decide} />
        </MemoryRouter>
      </AuthProvider>
    );
    return JSON.parse(screen.getByTestId('decision').textContent ?? '');
  }

  it('useRequireAuth answers a redirect with the return state', () => {
    expect(
      decisionFor(SIGNED_OUT, '/projects/1?a=b', () =>
        useRequireAuth({ signInPath: '/login' })
      )
    ).toEqual({
      kind: 'redirect',
      to: '/login',
      state: { from: { pathname: '/projects/1', search: '?a=b', hash: '' } },
    });
  });

  it('useRequireGuest answers a hand-off with the URL', () => {
    const url = `${IDENTITY_ORIGIN}${DEVICE_PATH}?user_code=XY`;
    expect(
      decisionFor(SIGNED_IN, `/login?returnTo=${encodeURIComponent(url)}`, () =>
        useRequireGuest(GUEST)
      )
    ).toEqual({ kind: 'handoff', url });
  });
});

describe('resolveReturnPath', () => {
  it('prefers a safe ?returnTo= over state.from', () => {
    expect(
      resolveReturnPath('/a', { from: { pathname: '/b' } }, '/home', '/login')
    ).toBe('/a');
  });

  it('falls back to state.from when ?returnTo= is unsafe', () => {
    expect(
      resolveReturnPath(
        'https://evil.example.test',
        { from: { pathname: '/b', search: '?c=d' } },
        '/home',
        '/login'
      )
    ).toBe('/b?c=d');
  });

  it('falls back to home for malformed state', () => {
    expect(resolveReturnPath(null, { from: 42 }, '/home', '/login')).toBe(
      '/home'
    );
    expect(resolveReturnPath(null, null, '/home', '/login')).toBe('/home');
  });
});

describe('identityHandOff', () => {
  const OPTIONS: IdentityHandOffOptions = {
    handOffPaths: [AUTHORIZE_PATH, DEVICE_PATH],
    identityOrigin: IDENTITY_ORIGIN,
    pageOrigin: PAGE_ORIGIN,
  };

  /** A sign-in query string carrying `returnTo` and any extra parameters. */
  function query(returnTo: string, extra: Record<string, string> = {}): string {
    return `?${new URLSearchParams({ returnTo, ...extra }).toString()}`;
  }

  it('reads an allowed hand-off with its query', () => {
    const url = `${IDENTITY_ORIGIN}${DEVICE_PATH}?user_code=XY`;
    expect(identityHandOff(query(url), OPTIONS)).toEqual({
      returnTo: url,
      reauthenticate: false,
    });
  });

  it('reads a search without its leading ?', () => {
    const url = `${IDENTITY_ORIGIN}${AUTHORIZE_PATH}?client_id=c`;
    expect(identityHandOff(query(url).slice(1), OPTIONS)?.returnTo).toBe(url);
  });

  it('flags prompt=login as a fresh sign-in', () => {
    const url = `${IDENTITY_ORIGIN}${AUTHORIZE_PATH}?client_id=c`;
    expect(identityHandOff(query(url, { prompt: 'login' }), OPTIONS)).toEqual({
      returnTo: url,
      reauthenticate: true,
    });
  });

  it('ignores any other prompt', () => {
    const url = `${IDENTITY_ORIGIN}${AUTHORIZE_PATH}`;
    expect(
      identityHandOff(query(url, { prompt: 'consent' }), OPTIONS)
        ?.reauthenticate
    ).toBe(false);
  });

  it('honours the page origin when the identity origin is empty', () => {
    const url = `${PAGE_ORIGIN}${DEVICE_PATH}`;
    expect(
      identityHandOff(query(url), { ...OPTIONS, identityOrigin: '' })
    ).toEqual({ returnTo: url, reauthenticate: false });
  });

  it.each([
    ['an off-origin URL', `https://evil.example.test${DEVICE_PATH}`],
    ['the page origin', `${PAGE_ORIGIN}${DEVICE_PATH}`],
    ['another identity path', `${IDENTITY_ORIGIN}/api/auth/logout`],
    ['a path prefix', `${IDENTITY_ORIGIN}${DEVICE_PATH}/extra`],
    ['credentials', `https://user:pw@id.example.test${DEVICE_PATH}`],
    ['a fragment', `${IDENTITY_ORIGIN}${DEVICE_PATH}#x`],
    ['a relative path', DEVICE_PATH],
    ['a javascript: URL', 'javascript:alert(1)'],
  ])('refuses %s', (_label, url) => {
    expect(identityHandOff(query(url, { prompt: 'login' }), OPTIONS)).toBe(
      null
    );
  });

  it('answers null without a returnTo or any allowed path', () => {
    const url = `${IDENTITY_ORIGIN}${DEVICE_PATH}`;
    expect(identityHandOff('?prompt=login', OPTIONS)).toBe(null);
    expect(
      identityHandOff(query(url), {
        identityOrigin: IDENTITY_ORIGIN,
        pageOrigin: PAGE_ORIGIN,
      })
    ).toBe(null);
  });

  it('useIdentityHandOff reads the current URL', () => {
    const url = `${IDENTITY_ORIGIN}${DEVICE_PATH}?user_code=XY`;

    /** Prints the hand-off as JSON. */
    function Probe(): ReactNode {
      return (
        <span data-testid="handoff">
          {JSON.stringify(useIdentityHandOff(OPTIONS))}
        </span>
      );
    }

    render(
      <MemoryRouter
        initialEntries={[`/login${query(url, { prompt: 'login' })}`]}
      >
        <Probe />
      </MemoryRouter>
    );
    expect(JSON.parse(screen.getByTestId('handoff').textContent ?? '')).toEqual(
      { returnTo: url, reauthenticate: true }
    );
  });

  it('useIdentityHandOff keeps one object across renders', () => {
    const url = `${IDENTITY_ORIGIN}${DEVICE_PATH}`;
    const seen: unknown[] = [];

    /** Records each render's hand-off. */
    function Probe({ tick }: { tick: number }): ReactNode {
      seen.push(useIdentityHandOff(OPTIONS));
      return <span>{tick}</span>;
    }

    const { rerender } = render(
      <MemoryRouter initialEntries={[`/login${query(url)}`]}>
        <Probe tick={1} />
      </MemoryRouter>
    );
    rerender(
      <MemoryRouter initialEntries={[`/login${query(url)}`]}>
        <Probe tick={2} />
      </MemoryRouter>
    );
    expect(seen).toHaveLength(2);
    expect(seen[0]).not.toBe(null);
    expect(seen[1]).toBe(seen[0]);
  });
});
