import {
  clearPolledQueryCache,
  usePolledQuery,
} from '@webbpulse/api-client/react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { AuthProvider } from './react.js';
import { StubAuthClient } from './testing.js';

interface User {
  id: string;
}

/**
 * Encodes text as unpadded base64url, the JWT segment encoding.
 *
 * @param text - The text to encode.
 * @returns The encoded segment.
 */
function base64Url(text: string): string {
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Builds an unsigned JWT for a subject.
 *
 * @param subject - The `sub` claim.
 * @param issuedAt - The `iat` claim, so two tokens for one subject differ.
 * @returns The token.
 */
function tokenFor(subject: string, issuedAt = 1): string {
  return [
    base64Url(JSON.stringify({ alg: 'none', typ: 'JWT' })),
    base64Url(JSON.stringify({ sub: subject, iat: issuedAt })),
    'signature',
  ].join('.');
}

/**
 * A stub client whose access token is a JWT naming the signed-in user, so the
 * provider can tell one user from the next.
 */
class SubjectStubClient extends StubAuthClient<User> {
  private issuedAt = 1;

  /**
   * A JWT whose `sub` is the signed-in user's id, or null when signed out.
   *
   * @returns The access token, or null.
   */
  override getAccessToken(): string | null {
    const { user, hasAccessToken } = this.getState();
    return hasAccessToken && user !== null
      ? tokenFor(user.id, this.issuedAt)
      : null;
  }

  /** Rotates the token for the same user and notifies subscribers. */
  rotateToken(): void {
    this.issuedAt += 1;
    this.patch({});
  }
}

const PENDING: Promise<string> = new Promise(() => undefined);

/**
 * Reads the shared `projects` query and records the data of every render.
 *
 * @param props - The fetcher to read with and the list each render's data is
 *   pushed onto.
 * @returns The rendered data.
 */
function Projects({
  fetcher,
  renders,
}: {
  fetcher: () => Promise<string>;
  renders: unknown[];
}): React.ReactNode {
  const { data } = usePolledQuery(fetcher, {
    queryKey: ['projects'],
    intervalMs: 0,
  });
  renders.push(data);
  return (
    <span data-testid="projects">
      {typeof data === 'string' ? data : 'none'}
    </span>
  );
}

/**
 * Mounts a projects view under the provider, waits for its data, and
 * unmounts it, leaving the read in the shared cache.
 *
 * @param client - The client to provide.
 * @param data - The data the read answers with.
 */
async function warmProjects(
  client: SubjectStubClient,
  data: string
): Promise<void> {
  const view = render(
    <AuthProvider client={client} initializeOnMount={false}>
      <Projects fetcher={() => Promise.resolve(data)} renders={[]} />
    </AuthProvider>
  );
  await waitFor(() => {
    expect(screen.getByTestId('projects').textContent).toBe(data);
  });
  view.unmount();
}

/**
 * Mounts a projects view whose read never answers, and returns the data of
 * its first render: what the shared cache held for the key.
 *
 * @param client - The client to provide.
 * @returns The first render's data.
 */
function firstPaint(client: SubjectStubClient): unknown {
  const renders: unknown[] = [];
  render(
    <AuthProvider client={client} initializeOnMount={false}>
      <Projects fetcher={() => PENDING} renders={renders} />
    </AuthProvider>
  );
  return renders[0];
}

/**
 * Keeps a provider mounted on the client so it sees every session change,
 * as the app root's provider would.
 *
 * @param client - The client to provide.
 */
function mountRoot(client: SubjectStubClient): void {
  render(
    <AuthProvider client={client} initializeOnMount={false}>
      {null}
    </AuthProvider>
  );
}

afterEach(() => {
  cleanup();
  clearPolledQueryCache();
});

describe('AuthProvider identity cache clearing', () => {
  it("never paints user A's cached data for user B after a sign-out", async () => {
    const client = new SubjectStubClient({ user: { id: 'user-a' } });
    mountRoot(client);
    await warmProjects(client, 'projects of A');

    act(() => {
      client.moveTo('signed-out');
    });
    act(() => {
      client.moveTo({ user: { id: 'user-b' } });
    });

    expect(firstPaint(client)).toBeNull();
  });

  it('clears on a switch from one user to another without a sign-out', async () => {
    const client = new SubjectStubClient({ user: { id: 'user-a' } });
    mountRoot(client);
    await warmProjects(client, 'projects of A');

    act(() => {
      client.moveTo({ user: { id: 'user-b' } });
    });

    expect(firstPaint(client)).toBeNull();
  });

  it('keeps the cache through the first sign-in of the page load', async () => {
    const client = new SubjectStubClient('loading');
    mountRoot(client);
    await warmProjects(client, 'restored projects');

    act(() => {
      client.moveTo({ user: { id: 'user-a' } });
    });

    expect(firstPaint(client)).toBe('restored projects');
  });

  it('keeps the cache through a token refresh for the same user', async () => {
    const client = new SubjectStubClient({ user: { id: 'user-a' } });
    mountRoot(client);
    await warmProjects(client, 'projects of A');

    act(() => {
      client.patch({ status: 'loading' });
    });
    act(() => {
      client.rotateToken();
      client.patch({ status: 'authenticated' });
    });

    expect(firstPaint(client)).toBe('projects of A');
  });

  it('keeps the cache while an outage drops the token of a live session', async () => {
    const client = new SubjectStubClient({ user: { id: 'user-a' } });
    mountRoot(client);
    await warmProjects(client, 'projects of A');

    act(() => {
      client.patch({ hasAccessToken: false });
    });
    act(() => {
      client.patch({ hasAccessToken: true });
    });

    expect(firstPaint(client)).toBe('projects of A');
  });

  it('clears on a sign-out when the token names no subject', async () => {
    const client = new StubAuthClient<User>({ user: { id: 'user-a' } });
    render(
      <AuthProvider client={client} initializeOnMount={false}>
        {null}
      </AuthProvider>
    );
    const warm = render(
      <AuthProvider client={client} initializeOnMount={false}>
        <Projects
          fetcher={() => Promise.resolve('projects of A')}
          renders={[]}
        />
      </AuthProvider>
    );
    await waitFor(() => {
      expect(screen.getByTestId('projects').textContent).toBe('projects of A');
    });
    warm.unmount();

    act(() => {
      client.moveTo('signed-out');
    });

    const renders: unknown[] = [];
    render(
      <AuthProvider client={client} initializeOnMount={false}>
        <Projects fetcher={() => PENDING} renders={renders} />
      </AuthProvider>
    );
    expect(renders[0]).toBeNull();
  });
});
