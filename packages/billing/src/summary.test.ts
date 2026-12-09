import { describe, expect, it } from 'vitest';

import {
  billingDisplayState,
  BillingResponseError,
  parseBillingSummary,
  parseSessionUrl,
  usageLimitState,
} from './summary.js';

const WIRE = {
  state: 'entitled',
  status: 'active',
  plan: {
    lookup_key: 'tf_team_monthly',
    name: 'Team',
    features: ['sso'],
    limits: [{ meter: 'tf.runs', kind: 'hard', included: 100 }],
  },
  quantity: 3,
  trial_end: null,
  current_period_end: '2027-01-01T00:00:00Z',
  grace_ends_at: null,
  source: 'stripe',
  usage: [
    {
      meter: 'tf.runs',
      used: 40,
      included: 100,
      period_end: '2027-01-01T00:00:00Z',
    },
  ],
};

describe('parseBillingSummary', () => {
  it('maps the snake case wire shape', () => {
    expect(parseBillingSummary(WIRE)).toEqual({
      state: 'entitled',
      status: 'active',
      plan: {
        lookupKey: 'tf_team_monthly',
        name: 'Team',
        features: ['sso'],
        limits: [{ meter: 'tf.runs', kind: 'hard', included: 100 }],
        isFree: false,
      },
      quantity: 3,
      trialEnd: null,
      currentPeriodEnd: '2027-01-01T00:00:00Z',
      graceEndsAt: null,
      source: 'stripe',
      usage: [
        {
          meter: 'tf.runs',
          used: 40,
          included: 100,
          periodEnd: '2027-01-01T00:00:00Z',
        },
      ],
    });
  });

  it('reads a free plan with no subscription', () => {
    const summary = parseBillingSummary({
      ...WIRE,
      state: 'entitled',
      status: null,
      plan: { ...WIRE.plan, is_free: true },
    });
    expect(summary.status).toBeNull();
    expect(summary.plan?.isFree).toBe(true);
  });

  it.each([
    ['an unknown state', { ...WIRE, state: 'happy' }],
    ['an unknown status', { ...WIRE, status: 'pending' }],
    ['a fractional quantity', { ...WIRE, quantity: 1.5 }],
    ['an unknown source', { ...WIRE, source: 'paypal' }],
    ['a missing usage array', { ...WIRE, usage: undefined }],
    [
      'an unknown limit kind',
      {
        ...WIRE,
        plan: {
          ...WIRE.plan,
          limits: [{ meter: 'x', kind: 'soft', included: 1 }],
        },
      },
    ],
    [
      'a non-boolean is_free',
      { ...WIRE, plan: { ...WIRE.plan, is_free: 'yes' } },
    ],
    ['a numeric trial_end', { ...WIRE, trial_end: 12 }],
  ])('rejects %s', (_label, body) => {
    expect(() => parseBillingSummary(body)).toThrow(BillingResponseError);
  });
});

describe('parseSessionUrl', () => {
  it('accepts an https URL', () => {
    expect(parseSessionUrl({ url: 'https://checkout.stripe.com/c/x' })).toBe(
      'https://checkout.stripe.com/c/x'
    );
  });

  it.each([
    ['a javascript URL', { url: 'javascript:alert(1)' }],
    ['a plain http URL', { url: 'http://checkout.stripe.com/c/x' }],
    ['a relative URL', { url: '/c/x' }],
    ['no URL', {}],
  ])('rejects %s', (_label, body) => {
    expect(() => parseSessionUrl(body)).toThrow(BillingResponseError);
  });
});

describe('billingDisplayState', () => {
  const base = parseBillingSummary(WIRE);

  it.each([
    ['trialing', { ...base, status: 'trialing' as const }],
    ['active', base],
    [
      'grace',
      { ...base, state: 'grace' as const, status: 'past_due' as const },
    ],
    [
      'lapsed',
      { ...base, state: 'lapsed' as const, status: 'unpaid' as const },
    ],
    ['none', { ...base, state: 'none' as const, status: null, plan: null }],
    ['comp', { ...base, source: 'comp' as const, status: null }],
    [
      'free',
      {
        ...base,
        state: 'none' as const,
        status: null,
        plan: base.plan === null ? null : { ...base.plan, isFree: true },
      },
    ],
  ])('shows %s', (expected, summary) => {
    expect(billingDisplayState(summary)).toBe(expected);
  });
});

describe('usageLimitState', () => {
  it.each([
    [null, 5, 'unlimited'],
    [10, 5, 'within'],
    [10, 10, 'reached'],
    [10, 11, 'over'],
  ] as const)('included %s, used %s is %s', (included, used, expected) => {
    expect(usageLimitState({ meter: 'm', used, included, periodEnd: '' })).toBe(
      expected
    );
  });
});
