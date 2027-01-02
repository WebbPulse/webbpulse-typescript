import { act, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { describe, expect, it, vi, type Mock } from 'vitest';

import { createAuthClient, type AuthClient } from './auth-client.js';
import { AuthSessionEndedError } from './errors.js';
import { useSessionEnded, createAuthContext } from './react.js';
import {
  errorResponse,
  stubAccessToken,
  tokenResponse,
  unauthorizedResponse,
} from './testing.js';

interface User {
  id: string;
  email: string;
}

const typed = createAuthContext<User>();

const ALICE: User = { id: 'u_1', email: 'alice@example.test' };

function serverErrorResponse(): Response {
  return errorResponse(500, 'Upstream exploded.');
}

function clientWith(responses: (call: number) => Response): {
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
    loadUser: () => Promise.resolve(ALICE),
    clientOptions: { fetch: fetchMock, retries: 0 },
  });
  return { client, fetchMock };
}

/** Renders the fields under test as text, so assertions read off the DOM. */
function Probe(): React.ReactNode {
  const { status, error } = typed.useAuthState();
  const sessionEnded = useSessionEnded();
  return (
    <div>
      <span data-testid="status">{status}</span>
      <span data-testid="error">{error === null ? 'none' : error.name}</span>
      <span data-testid="ended">
        {sessionEnded === null ? 'none' : sessionEnded.reason}
      </span>
    </div>
  );
}

describe('sessionEnded on AuthState', () => {
  it('is set by an ordinary 401 expiry and fires the prop exactly once', async () => {
    const { client } = clientWith((call) =>
      call === 0 ? tokenResponse() : unauthorizedResponse()
    );
    const onSessionEnded = vi.fn();

    render(
      <typed.AuthProvider client={client} onSessionEnded={onSessionEnded}>
        <Probe />
      </typed.AuthProvider>
    );
    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('authenticated');
    });
    expect(screen.getByTestId('ended').textContent).toBe('none');

    await act(async () => {
      await client.refresh();
    });

    expect(screen.getByTestId('ended').textContent).toBe('refresh-failed');
    expect(screen.getByTestId('error').textContent).toBe('none');
    expect(onSessionEnded).toHaveBeenCalledTimes(1);
    const received: unknown = onSessionEnded.mock.calls[0]?.[0];
    expect(received).toBeInstanceOf(AuthSessionEndedError);
    expect((received as AuthSessionEndedError).reason).toBe('refresh-failed');
  });

  it('is set alongside error by a non-401 failure', async () => {
    const { client } = clientWith((call) =>
      call === 0 ? tokenResponse() : serverErrorResponse()
    );
    const onSessionEnded = vi.fn();

    render(
      <typed.AuthProvider client={client} onSessionEnded={onSessionEnded}>
        <Probe />
      </typed.AuthProvider>
    );
    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('authenticated');
    });

    await act(async () => {
      await client.refresh();
    });

    expect(screen.getByTestId('ended').textContent).toBe('refresh-failed');
    expect(screen.getByTestId('error').textContent).toBe(
      'AuthSessionEndedError'
    );
    expect(onSessionEnded).toHaveBeenCalledTimes(1);
  });

  it('is cleared by a later successful login', async () => {
    const { client } = clientWith((call) => {
      if (call === 0) {
        return tokenResponse();
      }
      if (call === 1) {
        return unauthorizedResponse();
      }
      return tokenResponse(stubAccessToken('stub-user', 'a2'));
    });

    render(
      <typed.AuthProvider client={client}>
        <Probe />
      </typed.AuthProvider>
    );
    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('authenticated');
    });

    await act(async () => {
      await client.refresh();
    });
    expect(screen.getByTestId('ended').textContent).toBe('refresh-failed');

    await act(async () => {
      await client.login({
        email: ALICE.email,
        password: 'correct horse battery staple',
      });
    });

    expect(screen.getByTestId('status').textContent).toBe('authenticated');
    expect(screen.getByTestId('ended').textContent).toBe('none');
  });

  it('is cleared by a later successful initialize', async () => {
    const { client } = clientWith((call) =>
      call === 1 ? new Response(null, { status: 401 }) : tokenResponse()
    );

    render(
      <typed.AuthProvider client={client} initializeOnMount={false}>
        <Probe />
      </typed.AuthProvider>
    );

    await act(async () => {
      await client.initialize();
      await client.refresh();
    });
    expect(screen.getByTestId('ended').textContent).toBe('refresh-failed');

    await act(async () => {
      await client.initialize();
    });

    expect(screen.getByTestId('status').textContent).toBe('authenticated');
    expect(screen.getByTestId('ended').textContent).toBe('none');
  });

  it('stays null when the startup refresh found no cookie', async () => {
    const { client } = clientWith(() => unauthorizedResponse());
    const onSessionEnded = vi.fn();

    render(
      <typed.AuthProvider client={client} onSessionEnded={onSessionEnded}>
        <Probe />
      </typed.AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('anonymous');
    });
    expect(screen.getByTestId('ended').textContent).toBe('none');
    expect(onSessionEnded).not.toHaveBeenCalled();
  });

  it('fires the prop once under StrictMode double mounting', async () => {
    const { client } = clientWith((call) =>
      call === 0 ? tokenResponse() : unauthorizedResponse()
    );
    const onSessionEnded = vi.fn();

    render(
      <StrictMode>
        <typed.AuthProvider client={client} onSessionEnded={onSessionEnded}>
          <Probe />
        </typed.AuthProvider>
      </StrictMode>
    );
    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('authenticated');
    });

    await act(async () => {
      await client.refresh();
    });

    expect(onSessionEnded).toHaveBeenCalledTimes(1);
  });

  /**
   * StrictMode's double mount runs the fan-out effect twice against an ending
   * that is already in state, which is the case the dep array alone does not
   * cover because the snapshot never changes between the two runs.
   */
  it('fires the prop once when the session had already ended before mount', async () => {
    const { client } = clientWith((call) =>
      call === 0 ? tokenResponse() : unauthorizedResponse()
    );
    const onSessionEnded = vi.fn();

    await act(async () => {
      await client.login({ email: ALICE.email, password: 'pw' });
    });
    await act(async () => {
      await client.refresh();
    });
    expect(client.getState().sessionEnded).not.toBeNull();

    render(
      <StrictMode>
        <typed.AuthProvider
          client={client}
          initializeOnMount={false}
          onSessionEnded={onSessionEnded}
        >
          <Probe />
        </typed.AuthProvider>
      </StrictMode>
    );

    await waitFor(() => {
      expect(onSessionEnded).toHaveBeenCalledTimes(1);
    });
    expect(onSessionEnded).toHaveBeenCalledTimes(1);
  });

  it('fires again for a second, distinct ending', async () => {
    const { client } = clientWith((call) => {
      if (call === 0 || call === 2) {
        return tokenResponse();
      }
      return unauthorizedResponse();
    });
    const onSessionEnded = vi.fn();

    render(
      <typed.AuthProvider client={client} onSessionEnded={onSessionEnded}>
        <Probe />
      </typed.AuthProvider>
    );
    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('authenticated');
    });

    await act(async () => {
      await client.refresh();
    });
    expect(onSessionEnded).toHaveBeenCalledTimes(1);

    await act(async () => {
      await client.login({ email: ALICE.email, password: 'pw' });
    });
    expect(screen.getByTestId('ended').textContent).toBe('none');

    await act(async () => {
      await client.refresh();
    });

    expect(onSessionEnded).toHaveBeenCalledTimes(2);
  });

  it('fires the prop and the constructor callback together', async () => {
    const fromOption = vi.fn();
    let calls = 0;
    const fetchMock = vi.fn(() => {
      const response = calls === 0 ? tokenResponse() : unauthorizedResponse();
      calls += 1;
      return Promise.resolve(response);
    });
    const client = createAuthClient<User>({
      baseUrl: 'https://api.example.test',
      disableProactiveRefresh: true,
      loadUser: () => Promise.resolve(ALICE),
      onSessionEnded: fromOption,
      clientOptions: { fetch: fetchMock, retries: 0 },
    });
    const fromProp = vi.fn();

    render(
      <typed.AuthProvider client={client} onSessionEnded={fromProp}>
        <Probe />
      </typed.AuthProvider>
    );
    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('authenticated');
    });

    await act(async () => {
      await client.refresh();
    });

    expect(fromOption).toHaveBeenCalledTimes(1);
    expect(fromProp).toHaveBeenCalledTimes(1);
  });

  it('renders with no prop given', async () => {
    const { client } = clientWith((call) =>
      call === 0 ? tokenResponse() : unauthorizedResponse()
    );

    render(
      <typed.AuthProvider client={client}>
        <Probe />
      </typed.AuthProvider>
    );
    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('authenticated');
    });

    await act(async () => {
      await client.refresh();
    });

    expect(screen.getByTestId('ended').textContent).toBe('refresh-failed');
  });
});

/** An application that shows its sign-in view while nobody is signed in. */
function App(): React.ReactNode {
  const { status, error } = typed.useAuthState();
  return status === 'authenticated' ? (
    <p>Notes</p>
  ) : status === 'loading' ? (
    <p>Loading</p>
  ) : (
    <form aria-label="Sign in">
      {error !== null && <p role="alert">{error.message}</p>}
    </form>
  );
}

describe('a token that names no account', () => {
  it('leaves a page load on the sign-in view with the error, asked for once', async () => {
    const { client, fetchMock } = clientWith(() =>
      tokenResponse('opaque-token')
    );
    const onSessionEnded = vi.fn();
    const view = (
      <StrictMode>
        <typed.AuthProvider client={client} onSessionEnded={onSessionEnded}>
          <App />
        </typed.AuthProvider>
      </StrictMode>
    );

    const { rerender } = render(view);

    expect(await screen.findByRole('form', { name: 'Sign in' })).toBeDefined();
    const message = screen.getByRole('alert').textContent;
    expect(message).not.toBe('');
    expect(message).not.toContain('opaque-token');

    rerender(view);
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));

    expect(screen.getByRole('form', { name: 'Sign in' })).toBeDefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onSessionEnded).not.toHaveBeenCalled();
  });
});
