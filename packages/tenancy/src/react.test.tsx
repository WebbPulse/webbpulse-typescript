import { createApiClient, type ApiClient } from '@webbpulse/api-client';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ERASURE_COMMITMENT, type OrgDeletionReceipt } from './deletion.js';
import { parseOrgId, parseOrgSummary } from './orgs.js';
import {
  DEFAULT_ORG_STORAGE_KEY,
  DeleteOrgDialog,
  OrgProvider,
  OrgSwitcher,
  RequirePermission,
  useOrg,
  usePermission,
  useRole,
} from './react.js';
import { ORG_ROLES, type OrgPermission, type OrgRole } from './roles.js';

const ACME_ID = '01M9CSTD79807C31CYYGK897N9';
const GLOBEX_ID = '01M9CSV2H6H332KAFET1DM8G1H';

interface WireOrg {
  org_id: string;
  slug: string;
  name: string;
  status: string;
  role: string;
}

/**
 * Builds one `GET /me/orgs` entry in the wire shape.
 *
 * @param orgId - The org's ULID.
 * @param name - The display name; the slug is its lower case form.
 * @param role - The user's role.
 * @param status - The org's status.
 * @returns The wire entry.
 */
function wireOrg(
  orgId: string,
  name: string,
  role: OrgRole,
  status = 'active'
): WireOrg {
  return { org_id: orgId, slug: name.toLowerCase(), name, status, role };
}

/**
 * An API client whose fetch answers each call with the next body, repeating
 * the last one.
 *
 * @param bodies - The org lists to serve, in order.
 * @returns The client and its fetch mock.
 */
function clientServing(...bodies: unknown[][]): {
  client: ApiClient;
  fetchMock: ReturnType<typeof vi.fn>;
} {
  let index = 0;
  const fetchMock = vi.fn(() => {
    const body = bodies.at(Math.min(index, bodies.length - 1));
    index += 1;
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );
  });
  return {
    client: createApiClient({
      baseUrl: 'https://api.example.test',
      fetch: fetchMock,
      retries: 0,
    }),
    fetchMock,
  };
}

/**
 * Renders the current org's name and role, and a refresh button.
 *
 * @returns The probe.
 */
function CurrentOrg(): ReactElement {
  const { org, refresh } = useOrg();
  const role = useRole();
  return (
    <div>
      <span data-testid="current">{org.name}</span>
      <span data-testid="role">{role}</span>
      <button type="button" onClick={refresh}>
        refresh
      </button>
    </div>
  );
}

/**
 * Renders whether the current org grants a permission.
 *
 * @param props - The permission to probe.
 * @returns The probe.
 */
function PermissionProbe({
  permission,
}: {
  permission: OrgPermission;
}): ReactElement {
  return (
    <span data-testid={permission}>{String(usePermission(permission))}</span>
  );
}

/** A `Storage` held in memory, standing in for the browser's. */
class MemoryStorage implements Storage {
  private readonly entries = new Map<string, string>();

  /** The number of stored keys. */
  get length(): number {
    return this.entries.size;
  }

  /** Removes every key. */
  clear(): void {
    this.entries.clear();
  }

  /**
   * @param key - The key to read.
   * @returns The stored value, or null.
   */
  getItem(key: string): string | null {
    return this.entries.get(key) ?? null;
  }

  /**
   * @param index - A position in insertion order.
   * @returns The key at that position, or null.
   */
  key(index: number): string | null {
    return [...this.entries.keys()].at(index) ?? null;
  }

  /**
   * @param key - The key to remove.
   */
  removeItem(key: string): void {
    this.entries.delete(key);
  }

  /**
   * @param key - The key to write.
   * @param value - The value to store.
   */
  setItem(key: string, value: string): void {
    this.entries.set(key, value);
  }
}

let localStorage: Storage = new MemoryStorage();

beforeEach(() => {
  localStorage = new MemoryStorage();
  vi.stubGlobal('localStorage', localStorage);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('OrgProvider', () => {
  it('renders the loading fallback, then the first org', async () => {
    const { client } = clientServing([
      wireOrg(ACME_ID, 'Acme', 'owner'),
      wireOrg(GLOBEX_ID, 'Globex', 'viewer'),
    ]);
    render(
      <OrgProvider client={client} loading={<span>loading</span>}>
        <CurrentOrg />
      </OrgProvider>
    );
    expect(screen.getByText('loading')).toBeTruthy();
    expect((await screen.findByTestId('current')).textContent).toBe('Acme');
    await waitFor(() => {
      expect(localStorage.getItem(DEFAULT_ORG_STORAGE_KEY)).toBe(ACME_ID);
    });
  });

  it('switches orgs through the switcher and remembers the choice', async () => {
    const { client } = clientServing([
      wireOrg(ACME_ID, 'Acme', 'owner'),
      wireOrg(GLOBEX_ID, 'Globex', 'viewer'),
    ]);
    render(
      <OrgProvider client={client}>
        <OrgSwitcher />
        <CurrentOrg />
      </OrgProvider>
    );
    const select = await screen.findByRole('combobox', {
      name: 'Organization',
    });
    fireEvent.change(select, { target: { value: GLOBEX_ID } });
    expect(screen.getByTestId('current').textContent).toBe('Globex');
    expect(screen.getByTestId('role').textContent).toBe('viewer');
    expect(localStorage.getItem(DEFAULT_ORG_STORAGE_KEY)).toBe(GLOBEX_ID);
  });

  it('restores the remembered org', async () => {
    localStorage.setItem(DEFAULT_ORG_STORAGE_KEY, GLOBEX_ID);
    const { client } = clientServing([
      wireOrg(ACME_ID, 'Acme', 'owner'),
      wireOrg(GLOBEX_ID, 'Globex', 'viewer'),
    ]);
    render(
      <OrgProvider client={client}>
        <CurrentOrg />
      </OrgProvider>
    );
    expect((await screen.findByTestId('current')).textContent).toBe('Globex');
  });

  it('ignores a switch to an org the user does not belong to', async () => {
    const { client } = clientServing([wireOrg(ACME_ID, 'Acme', 'owner')]);
    /**
     * A button that switches to an org the user does not belong to.
     *
     * @returns The button.
     */
    function SwitchAway(): ReactElement {
      const { switchOrg } = useOrg();
      return (
        <button type="button" onClick={() => switchOrg(parseOrgId(GLOBEX_ID))}>
          away
        </button>
      );
    }
    render(
      <OrgProvider client={client}>
        <SwitchAway />
        <CurrentOrg />
      </OrgProvider>
    );
    fireEvent.click(await screen.findByText('away'));
    expect(screen.getByTestId('current').textContent).toBe('Acme');
  });

  it('falls back when the remembered org is no longer the user’s', async () => {
    localStorage.setItem(DEFAULT_ORG_STORAGE_KEY, GLOBEX_ID);
    const { client } = clientServing([wireOrg(ACME_ID, 'Acme', 'member')]);
    render(
      <OrgProvider client={client}>
        <CurrentOrg />
      </OrgProvider>
    );
    expect((await screen.findByTestId('current')).textContent).toBe('Acme');
    await waitFor(() => {
      expect(localStorage.getItem(DEFAULT_ORG_STORAGE_KEY)).toBe(ACME_ID);
    });
  });

  it('drops an org the user lost access to after a 404 and a refresh', async () => {
    localStorage.setItem(DEFAULT_ORG_STORAGE_KEY, GLOBEX_ID);
    const { client, fetchMock } = clientServing(
      [
        wireOrg(ACME_ID, 'Acme', 'owner'),
        wireOrg(GLOBEX_ID, 'Globex', 'admin'),
      ],
      [wireOrg(ACME_ID, 'Acme', 'owner')]
    );
    render(
      <OrgProvider client={client}>
        <CurrentOrg />
      </OrgProvider>
    );
    expect((await screen.findByTestId('current')).textContent).toBe('Globex');
    act(() => {
      fireEvent.click(screen.getByText('refresh'));
    });
    await waitFor(() => {
      expect(screen.getByTestId('current').textContent).toBe('Acme');
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('renders the empty fallback when no org is selectable', async () => {
    const { client } = clientServing([
      wireOrg(ACME_ID, 'Acme', 'owner', 'deleting'),
    ]);
    render(
      <OrgProvider client={client} empty={<span>no orgs</span>}>
        <CurrentOrg />
      </OrgProvider>
    );
    expect(await screen.findByText('no orgs')).toBeTruthy();
  });

  it('renders the error fallback for a body that breaks the contract', async () => {
    const { client } = clientServing([{ org_id: 'nope' }]);
    render(
      <OrgProvider
        client={client}
        renderError={(error) => <span>{error.name}</span>}
      >
        <CurrentOrg />
      </OrgProvider>
    );
    expect(await screen.findByText('TenancyResponseError')).toBeTruthy();
  });

  it('throws from useOrg outside a provider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => render(<CurrentOrg />)).toThrow(/OrgProvider/);
  });
});

describe('permission gating', () => {
  const EXPECTED: Readonly<Record<OrgRole, readonly OrgPermission[]>> = {
    owner: ['billing:manage', 'data:write', 'members:manage'],
    admin: ['data:write', 'members:manage'],
    billing: ['billing:manage'],
    member: ['data:write'],
    viewer: [],
  };
  const PROBED: readonly OrgPermission[] = [
    'billing:manage',
    'data:write',
    'members:manage',
  ];

  it.each(ORG_ROLES)('gates on permissions for a %s', async (role) => {
    const { client } = clientServing([wireOrg(ACME_ID, 'Acme', role)]);
    render(
      <OrgProvider client={client}>
        {PROBED.map((permission) => (
          <PermissionProbe key={permission} permission={permission} />
        ))}
        <RequirePermission
          permission="data:write"
          fallback={<span>read only</span>}
        >
          <span>editor</span>
        </RequirePermission>
      </OrgProvider>
    );
    await screen.findByTestId('data:write');
    for (const permission of PROBED) {
      expect(screen.getByTestId(permission).textContent).toBe(
        String(EXPECTED[role].includes(permission))
      );
    }
    const canWrite = EXPECTED[role].includes('data:write');
    expect(screen.queryByText(canWrite ? 'editor' : 'read only')).toBeTruthy();
    expect(screen.queryByText(canWrite ? 'read only' : 'editor')).toBeNull();
  });

  it('narrows a suspended org to reads and billing:manage', async () => {
    const { client } = clientServing([
      wireOrg(ACME_ID, 'Acme', 'owner', 'suspended'),
    ]);
    render(
      <OrgProvider client={client}>
        <PermissionProbe permission="data:write" />
        <PermissionProbe permission="data:read" />
        <PermissionProbe permission="billing:manage" />
      </OrgProvider>
    );
    expect((await screen.findByTestId('data:write')).textContent).toBe('false');
    expect(screen.getByTestId('data:read').textContent).toBe('true');
    expect(screen.getByTestId('billing:manage').textContent).toBe('true');
  });

  it('checks another org by id', async () => {
    const { client } = clientServing([
      wireOrg(ACME_ID, 'Acme', 'viewer'),
      wireOrg(GLOBEX_ID, 'Globex', 'owner'),
    ]);
    render(
      <OrgProvider client={client}>
        <RequirePermission
          permission="billing:manage"
          orgId={parseOrgId(GLOBEX_ID)}
        >
          <span>globex billing</span>
        </RequirePermission>
        <RequirePermission permission="billing:manage">
          <span>acme billing</span>
        </RequirePermission>
      </OrgProvider>
    );
    expect(await screen.findByText('globex billing')).toBeTruthy();
    expect(screen.queryByText('acme billing')).toBeNull();
  });
});

describe('OrgSwitcher', () => {
  it('shows a create button only when asked', async () => {
    const onCreateOrg = vi.fn();
    const { client } = clientServing([wireOrg(ACME_ID, 'Acme', 'owner')]);
    render(
      <OrgProvider client={client}>
        <OrgSwitcher onCreateOrg={onCreateOrg} createOrgLabel="Add" />
      </OrgProvider>
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Add' }));
    expect(onCreateOrg).toHaveBeenCalledTimes(1);
  });
});

const RECEIPT = {
  org_id: ACME_ID,
  shredded_at: '2026-12-09T10:00:00Z',
  unrecoverable_by: '2027-01-08T10:00:00Z',
};

/**
 * Builds a JSON response.
 *
 * @param body - The body to serialise.
 * @param status - The HTTP status.
 * @returns The response.
 */
function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/**
 * An API client that serves one org list on GET and answers DELETE with the
 * given response.
 *
 * @param orgs - The org list for `GET /me/orgs`.
 * @param deletion - The response to `DELETE /orgs/{org_id}`.
 * @returns The client and its fetch mock.
 */
function clientDeleting(
  orgs: unknown[],
  deletion: () => Promise<Response>
): { client: ApiClient; fetchMock: ReturnType<typeof vi.fn> } {
  const fetchMock = vi.fn(
    (_input: string | URL | Request, init?: RequestInit) =>
      init?.method === 'DELETE'
        ? deletion()
        : Promise.resolve(jsonResponse(orgs))
  );
  return {
    client: createApiClient({
      baseUrl: 'https://api.example.test',
      fetch: fetchMock,
      retries: 0,
    }),
    fetchMock,
  };
}

/**
 * Counts the DELETE calls a fetch mock received.
 *
 * @param fetchMock - The mock.
 * @returns The number of DELETE calls.
 */
function deleteCalls(fetchMock: ReturnType<typeof vi.fn>): number {
  return fetchMock.mock.calls.filter((call: unknown[]) => {
    const init: unknown = call[1];
    return (
      typeof init === 'object' &&
      init !== null &&
      'method' in init &&
      init.method === 'DELETE'
    );
  }).length;
}

describe('DeleteOrgDialog', () => {
  const acme = parseOrgSummary(wireOrg(ACME_ID, 'Acme', 'owner'));

  it.each(['admin', 'billing', 'member', 'viewer'] as const)(
    'renders nothing for a %s',
    async (role) => {
      const { client } = clientDeleting([wireOrg(ACME_ID, 'Acme', role)], () =>
        Promise.resolve(jsonResponse(RECEIPT))
      );
      render(
        <OrgProvider client={client}>
          <span>ready</span>
          <DeleteOrgDialog
            org={parseOrgSummary(wireOrg(ACME_ID, 'Acme', role))}
            onDeleted={vi.fn()}
          />
        </OrgProvider>
      );
      await screen.findByText('ready');
      expect(screen.queryByText(ERASURE_COMMITMENT)).toBeNull();
      expect(screen.queryByRole('button')).toBeNull();
    }
  );

  it('renders nothing for an org already being deleted', async () => {
    const { client } = clientDeleting(
      [
        wireOrg(GLOBEX_ID, 'Globex', 'owner'),
        wireOrg(ACME_ID, 'Acme', 'owner', 'deleting'),
      ],
      () => Promise.resolve(jsonResponse(RECEIPT))
    );
    render(
      <OrgProvider client={client}>
        <span>ready</span>
        <DeleteOrgDialog
          org={parseOrgSummary(wireOrg(ACME_ID, 'Acme', 'owner', 'deleting'))}
          onDeleted={vi.fn()}
        />
      </OrgProvider>
    );
    await screen.findByText('ready');
    expect(screen.queryByText(ERASURE_COMMITMENT)).toBeNull();
  });

  it('shows the commitment and enables delete only once the slug matches', async () => {
    const { client, fetchMock } = clientDeleting(
      [wireOrg(ACME_ID, 'Acme', 'owner')],
      () => Promise.resolve(jsonResponse(RECEIPT))
    );
    render(
      <OrgProvider client={client}>
        <DeleteOrgDialog org={acme} onDeleted={vi.fn()} />
      </OrgProvider>
    );
    expect(await screen.findByText(ERASURE_COMMITMENT)).toBeTruthy();
    expect(screen.getByText('Type acme to confirm.')).toBeTruthy();
    const button = screen.getByRole('button', { name: 'Delete organization' });
    const input = screen.getByLabelText('Organization slug');
    expect(button).toHaveProperty('disabled', true);
    fireEvent.change(input, { target: { value: 'Acme' } });
    expect(button).toHaveProperty('disabled', true);
    fireEvent.submit(button);
    expect(deleteCalls(fetchMock)).toBe(0);
    fireEvent.change(input, { target: { value: 'acme' } });
    expect(button).toHaveProperty('disabled', false);
  });

  it('deletes the org and shows the receipt', async () => {
    const onDeleted = vi.fn<(receipt: OrgDeletionReceipt) => void>();
    const { client, fetchMock } = clientDeleting(
      [wireOrg(ACME_ID, 'Acme', 'owner')],
      () => Promise.resolve(jsonResponse(RECEIPT))
    );
    render(
      <OrgProvider client={client}>
        <DeleteOrgDialog org={acme} onDeleted={onDeleted} />
      </OrgProvider>
    );
    fireEvent.change(await screen.findByLabelText('Organization slug'), {
      target: { value: 'acme' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'Delete organization' })
    );
    expect(await screen.findByText(RECEIPT.unrecoverable_by)).toBeTruthy();
    expect(screen.getByText(RECEIPT.shredded_at)).toBeTruthy();
    expect(screen.getByText(ERASURE_COMMITMENT)).toBeTruthy();
    expect(onDeleted).toHaveBeenCalledWith({
      orgId: ACME_ID,
      shreddedAt: RECEIPT.shredded_at,
      unrecoverableBy: RECEIPT.unrecoverable_by,
    });
    expect(deleteCalls(fetchMock)).toBe(1);
    const deleteUrl: unknown = fetchMock.mock.calls
      .map((call: unknown[]) => call[0])
      .at(-1);
    expect(deleteUrl).toBe(`https://api.example.test/orgs/${ACME_ID}`);
  });

  it('uses overridden strings and receipt rendering', async () => {
    const { client } = clientDeleting([wireOrg(ACME_ID, 'Acme', 'owner')], () =>
      Promise.resolve(jsonResponse(RECEIPT))
    );
    render(
      <OrgProvider client={client}>
        <DeleteOrgDialog
          org={acme}
          onDeleted={vi.fn()}
          title="Remove workspace"
          confirmPrompt={(slug) => `Enter ${slug}`}
          confirmInputLabel="Workspace slug"
          deleteLabel="Remove"
          renderReceipt={(receipt) => <span>gone {receipt.orgId}</span>}
        />
      </OrgProvider>
    );
    expect(await screen.findByText('Remove workspace')).toBeTruthy();
    expect(screen.getByText('Enter acme')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Workspace slug'), {
      target: { value: 'acme' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText(`gone ${ACME_ID}`)).toBeTruthy();
  });

  it('shows the error message when the API refuses, and keeps the form', async () => {
    const onDeleted = vi.fn();
    const { client } = clientDeleting([wireOrg(ACME_ID, 'Acme', 'owner')], () =>
      Promise.resolve(jsonResponse({ detail: 'forbidden' }, 403))
    );
    render(
      <OrgProvider client={client}>
        <DeleteOrgDialog org={acme} onDeleted={onDeleted} />
      </OrgProvider>
    );
    fireEvent.change(await screen.findByLabelText('Organization slug'), {
      target: { value: 'acme' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'Delete organization' })
    );
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The organization could not be deleted.'
    );
    expect(onDeleted).not.toHaveBeenCalled();
    expect(
      screen.getByRole('button', { name: 'Delete organization' })
    ).toHaveProperty('disabled', false);
  });
});
