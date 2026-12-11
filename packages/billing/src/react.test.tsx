import { createApiClient, type ApiClient } from '@webbpulse/api-client';
import { parseOrgId, type OrgRole } from '@webbpulse/tenancy';
import { OrgProvider } from '@webbpulse/tenancy/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  BillingProvider,
  BillingStatusBanner,
  CheckoutButton,
  ManageBillingButton,
  PlanPicker,
  UsageMeters,
  useBilling,
} from './react.js';
import type { BillingSummary, PlanView } from './summary.js';

const ORG_ID = parseOrgId('01M9CSTD79807C31CYYGK897N9');
const CHECKOUT_URL = 'https://checkout.stripe.com/c/session';
const PORTAL_URL = 'https://billing.stripe.com/p/session';

const FREE: PlanView = {
  lookupKey: 'wax_free',
  name: 'Free',
  features: [],
  limits: [{ meter: 'audit.events_ingested', kind: 'hard', included: 100000 }],
  isFree: true,
};

const TEAM: PlanView = {
  lookupKey: 'wax_team_monthly',
  name: 'Team',
  features: ['sso'],
  limits: [
    { meter: 'audit.events_ingested', kind: 'overage', included: 1000000 },
  ],
  isFree: false,
};

const ACTIVE: BillingSummary = {
  state: 'entitled',
  status: 'active',
  plan: TEAM,
  quantity: 1,
  trialEnd: null,
  currentPeriodEnd: '2027-01-01T00:00:00Z',
  graceEndsAt: null,
  source: 'stripe',
  usage: [
    {
      meter: 'audit.events_ingested',
      used: 1200,
      included: 1000000,
      periodEnd: '2027-01-01T00:00:00Z',
    },
  ],
};

interface Calls {
  gets: string[];
  posts: { url: string; body: unknown }[];
}

/**
 * Resolves a fetch input to its URL string.
 *
 * @param input - What fetch was called with.
 * @returns The URL.
 */
function urlOf(input: string | URL | Request): string {
  if (typeof input === 'string') {
    return input;
  }
  return input instanceof URL ? input.href : input.url;
}

/**
 * Builds a JSON response.
 *
 * @param body - The body to encode.
 * @returns The response.
 */
function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

/**
 * An API client that serves the org list, a wire billing summary and the two
 * session routes, recording every POST.
 *
 * @param role - The user's role in the org.
 * @param billing - The wire billing body.
 * @returns The client and the recorded calls.
 */
function fakeApi(
  role: OrgRole,
  billing: unknown = {}
): { client: ApiClient; calls: Calls } {
  const calls: Calls = { gets: [], posts: [] };
  const fetchMock = vi.fn(
    (input: string | URL | Request, init?: RequestInit) => {
      const url = urlOf(input);
      if (init?.method === 'POST') {
        calls.posts.push({
          url,
          body: typeof init.body === 'string' ? JSON.parse(init.body) : null,
        });
        return Promise.resolve(
          json({
            url: url.endsWith('checkout-session') ? CHECKOUT_URL : PORTAL_URL,
          })
        );
      }
      if (url.endsWith('/me/orgs')) {
        return Promise.resolve(
          json([
            {
              org_id: ORG_ID,
              slug: 'acme',
              name: 'Acme',
              status: 'active',
              role,
            },
          ])
        );
      }
      calls.gets.push(url);
      return Promise.resolve(json(billing));
    }
  );
  return {
    client: createApiClient({
      baseUrl: 'https://api.example.test',
      fetch: fetchMock,
      retries: 0,
    }),
    calls,
  };
}

/**
 * Renders a tree inside an `OrgProvider` for one role.
 *
 * @param role - The user's role.
 * @param children - The tree.
 * @param billing - The wire billing body.
 * @returns The recorded calls.
 */
function renderAs(
  role: OrgRole,
  children: ReactNode,
  billing?: unknown
): Calls {
  const { client, calls } = fakeApi(role, billing);
  render(
    <OrgProvider client={client} loading={<span>loading</span>}>
      {children}
    </OrgProvider>
  );
  return calls;
}

/**
 * Renders a tree inside an `OrgProvider` and a `BillingProvider` with a path
 * prefix.
 *
 * @param basePath - The billing path prefix.
 * @param role - The user's role.
 * @param children - The tree.
 * @param billing - The wire billing body.
 * @returns The recorded calls.
 */
function renderUnder(
  basePath: string,
  role: OrgRole,
  children: ReactNode,
  billing?: unknown
): Calls {
  return renderAs(
    role,
    <BillingProvider basePath={basePath}>{children}</BillingProvider>,
    billing
  );
}

/**
 * Waits for the org list to load.
 */
async function orgsLoaded(): Promise<void> {
  await waitFor(() => {
    expect(screen.queryByText('loading')).toBeNull();
  });
}

/**
 * Renders the banner for a summary as an owner, with its actions on.
 *
 * @param summary - The summary to show.
 * @returns The recorded calls.
 */
async function bannerFor(summary: BillingSummary): Promise<Calls> {
  const calls = renderAs(
    'owner',
    <BillingStatusBanner
      summary={summary}
      orgId={ORG_ID}
      upgradeLookupKey={TEAM.lookupKey}
      formatDate={(iso) => iso.slice(0, 10)}
    />
  );
  await orgsLoaded();
  return calls;
}

const assign = vi.fn<(url: string) => void>();

beforeEach(() => {
  assign.mockReset();
  vi.stubGlobal('location', { ...globalThis.location, assign });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('BillingStatusBanner', () => {
  it('shows a trial with its end date', async () => {
    await bannerFor({
      ...ACTIVE,
      status: 'trialing',
      trialEnd: '2026-12-23T00:00:00Z',
    });
    const banner = screen.getByRole('status');
    expect(banner.dataset['billingState']).toBe('trialing');
    expect(banner.textContent).toContain('2026-12-23');
  });

  it('renders nothing for an active subscription', async () => {
    await bannerFor(ACTIVE);
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('alerts on past_due in grace and offers the portal', async () => {
    await bannerFor({
      ...ACTIVE,
      state: 'grace',
      status: 'past_due',
      graceEndsAt: '2026-12-16T00:00:00Z',
    });
    const banner = screen.getByRole('alert');
    expect(banner.dataset['billingState']).toBe('grace');
    expect(banner.textContent).toContain('2026-12-16');
    expect(screen.getByRole('button', { name: 'Manage billing' })).toBeTruthy();
  });

  it('alerts on a lapsed subscription', async () => {
    await bannerFor({ ...ACTIVE, state: 'lapsed', status: 'unpaid' });
    expect(screen.getByRole('alert').dataset['billingState']).toBe('lapsed');
  });

  it('calls out a comp grant', async () => {
    await bannerFor({ ...ACTIVE, source: 'comp', status: null });
    expect(screen.getByRole('status').dataset['billingState']).toBe('comp');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows a free plan as free, never lapsed, with an upgrade through Checkout', async () => {
    const calls = await bannerFor({
      ...ACTIVE,
      state: 'none',
      status: null,
      plan: FREE,
      currentPeriodEnd: null,
    });
    const banner = screen.getByRole('status');
    expect(banner.dataset['billingState']).toBe('free');
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Upgrade' }));
    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith(CHECKOUT_URL);
    });
    expect(calls.posts).toEqual([
      {
        url: `https://api.example.test/orgs/${ORG_ID}/billing/checkout-session`,
        body: { lookup_key: TEAM.lookupKey, quantity: 1 },
      },
    ]);
  });

  it.each([
    [
      'upgrade',
      { ...ACTIVE, state: 'none', status: null, plan: FREE },
      'Upgrade',
      'checkout-session',
    ],
    [
      'portal',
      { ...ACTIVE, state: 'lapsed', status: 'unpaid' },
      'Manage billing',
      'portal-session',
    ],
  ] as const)(
    'sends its %s action under a provider prefix',
    async (_action, summary, name, route) => {
      const calls = renderUnder(
        '/v1',
        'owner',
        <BillingStatusBanner
          summary={summary}
          orgId={ORG_ID}
          upgradeLookupKey={TEAM.lookupKey}
        />
      );
      await orgsLoaded();
      fireEvent.click(screen.getByRole('button', { name }));
      await waitFor(() => {
        expect(calls.posts).toHaveLength(1);
      });
      expect(calls.posts[0]?.url).toBe(
        `https://api.example.test/v1/orgs/${ORG_ID}/billing/${route}`
      );
    }
  );

  it('takes product copy over the defaults', async () => {
    renderAs(
      'owner',
      <BillingStatusBanner
        summary={{ ...ACTIVE, state: 'lapsed', status: 'canceled' }}
        messages={{ lapsed: () => 'Product copy' }}
      />
    );
    expect((await screen.findByRole('alert')).textContent).toBe('Product copy');
  });
});

describe('UsageMeters', () => {
  it('alerts when a hard limit is passed', async () => {
    renderAs(
      'member',
      <UsageMeters
        usage={[
          {
            meter: 'audit.events_ingested',
            used: 100001,
            included: 100000,
            periodEnd: '2027-01-01T00:00:00Z',
          },
        ]}
        limits={FREE.limits}
      />
    );
    await orgsLoaded();
    const meter = screen.getByRole('meter', { name: 'audit.events_ingested' });
    expect(meter.getAttribute('aria-valuenow')).toBe('100000');
    expect(screen.getByRole('alert').textContent).toBe('Limit reached');
    expect(
      screen.getByText('audit.events_ingested').closest('li')?.dataset[
        'limitState'
      ]
    ).toBe('over');
  });

  it('does not alert when an overage limit is passed', async () => {
    renderAs(
      'member',
      <UsageMeters
        usage={[
          {
            meter: 'audit.events_ingested',
            used: 1000001,
            included: 1000000,
            periodEnd: '2027-01-01T00:00:00Z',
          },
        ]}
        limits={TEAM.limits}
      />
    );
    await orgsLoaded();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Over the included amount')).toBeTruthy();
  });

  it('meters a free plan against its free limits', async () => {
    renderAs(
      'member',
      <UsageMeters
        usage={[
          {
            meter: 'audit.events_ingested',
            used: 2500,
            included: 100000,
            periodEnd: '2027-01-01T00:00:00Z',
          },
        ]}
        limits={FREE.limits}
      />
    );
    await orgsLoaded();
    expect(screen.getByText('2500 / 100000')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('PlanPicker', () => {
  it('marks the free plan current and offers Checkout for the paid one', async () => {
    renderAs(
      'owner',
      <PlanPicker
        plans={[FREE, TEAM]}
        current={FREE.lookupKey}
        orgId={ORG_ID}
      />
    );
    await orgsLoaded();
    const free = screen.getByText('Free').closest('li');
    expect(free?.dataset['current']).toBe('');
    expect(free?.dataset['free']).toBe('');
    expect(screen.getByText('Current plan')).toBeTruthy();
    expect(
      screen
        .getByRole('button', { name: 'Choose Team' })
        .getAttribute('data-billing-action')
    ).toBe('checkout');
  });

  it('calls onSelect without an org', async () => {
    const onSelect = vi.fn();
    renderAs(
      'owner',
      <PlanPicker
        plans={[FREE, TEAM]}
        current={TEAM.lookupKey}
        onSelect={onSelect}
      />
    );
    await orgsLoaded();
    fireEvent.click(screen.getByRole('button', { name: 'Choose Free' }));
    expect(onSelect).toHaveBeenCalledWith(FREE.lookupKey);
  });
});

describe('manage buttons', () => {
  /**
   * Both manage buttons for the test org.
   *
   * @returns The buttons.
   */
  function Buttons(): ReactElement {
    return (
      <>
        <CheckoutButton
          orgId={ORG_ID}
          lookupKey={TEAM.lookupKey}
          quantity={3}
        />
        <ManageBillingButton orgId={ORG_ID} />
      </>
    );
  }

  it.each(['viewer', 'member', 'admin'] as const)(
    'are hidden from a %s',
    async (role) => {
      renderAs(role, <Buttons />);
      await orgsLoaded();
      expect(screen.queryByRole('button')).toBeNull();
    }
  );

  it.each(['owner', 'billing'] as const)('are shown to %s', async (role) => {
    renderAs(role, <Buttons />);
    await orgsLoaded();
    expect(screen.getAllByRole('button')).toHaveLength(2);
  });

  it('opens the portal', async () => {
    const calls = renderAs('billing', <Buttons />);
    await orgsLoaded();
    fireEvent.click(screen.getByRole('button', { name: 'Manage billing' }));
    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith(PORTAL_URL);
    });
    expect(calls.posts.map((call) => call.url)).toEqual([
      `https://api.example.test/orgs/${ORG_ID}/billing/portal-session`,
    ]);
  });

  it('opens the portal under a provider prefix', async () => {
    const calls = renderUnder('/v1', 'billing', <Buttons />);
    await orgsLoaded();
    fireEvent.click(screen.getByRole('button', { name: 'Manage billing' }));
    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith(PORTAL_URL);
    });
    expect(calls.posts.map((call) => call.url)).toEqual([
      `https://api.example.test/v1/orgs/${ORG_ID}/billing/portal-session`,
    ]);
  });

  it.each([
    ['', `https://api.example.test/orgs/${ORG_ID}/billing/checkout-session`],
    [
      '/v1',
      `https://api.example.test/v1/orgs/${ORG_ID}/billing/checkout-session`,
    ],
  ])('opens Checkout under the prefix %j', async (basePath, url) => {
    const calls = renderUnder(basePath, 'owner', <Buttons />);
    await orgsLoaded();
    fireEvent.click(screen.getByRole('button', { name: 'Subscribe' }));
    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith(CHECKOUT_URL);
    });
    expect(calls.posts.map((call) => call.url)).toEqual([url]);
  });

  it('sends the quantity to Checkout', async () => {
    const calls = renderAs('owner', <Buttons />);
    await orgsLoaded();
    fireEvent.click(screen.getByRole('button', { name: 'Subscribe' }));
    await waitFor(() => {
      expect(calls.posts).toHaveLength(1);
    });
    expect(calls.posts[0]?.body).toEqual({
      lookup_key: TEAM.lookupKey,
      quantity: 3,
    });
  });
});

describe('useBilling', () => {
  /**
   * Renders the loaded summary's display fields.
   *
   * @returns The probe.
   */
  function Probe(): ReactElement {
    const { summary, error } = useBilling(ORG_ID);
    if (error !== undefined) {
      return <span>{error.name}</span>;
    }
    return <span data-testid="plan">{summary?.plan?.name ?? 'none'}</span>;
  }

  it('loads and validates the summary', async () => {
    renderAs('member', <Probe />, {
      state: 'entitled',
      status: 'trialing',
      plan: {
        lookup_key: TEAM.lookupKey,
        name: 'Team',
        features: [],
        limits: [],
      },
      quantity: 1,
      trial_end: '2026-12-23T00:00:00Z',
      current_period_end: null,
      grace_ends_at: null,
      source: 'stripe',
      usage: [],
    });
    await waitFor(() => {
      expect(screen.getByTestId('plan').textContent).toBe('Team');
    });
  });

  it.each([
    ['', `https://api.example.test/orgs/${ORG_ID}/billing`],
    ['/v1', `https://api.example.test/v1/orgs/${ORG_ID}/billing`],
  ])('reads the summary under the prefix %j', async (basePath, url) => {
    const calls = renderUnder(basePath, 'member', <Probe />, {
      state: 'none',
      status: null,
      plan: null,
      quantity: 0,
      trial_end: null,
      current_period_end: null,
      grace_ends_at: null,
      source: 'stripe',
      usage: [],
    });
    await waitFor(() => {
      expect(calls.gets).toEqual([url]);
    });
    await waitFor(() => {
      expect(screen.getByTestId('plan').textContent).toBe('none');
    });
  });

  it('surfaces a body that breaks the contract', async () => {
    renderAs('member', <Probe />, { state: 'bogus' });
    expect(await screen.findByText('BillingResponseError')).toBeTruthy();
  });
});
