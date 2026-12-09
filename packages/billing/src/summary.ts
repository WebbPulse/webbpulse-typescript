/**
 * The billing summary the API returns for an org, the boundary that validates
 * it, and the pure rules the components render from.
 */

/** Every Stripe subscription status the API reports. */
export const SUBSCRIPTION_STATUSES = [
  'incomplete',
  'incomplete_expired',
  'trialing',
  'active',
  'past_due',
  'canceled',
  'unpaid',
  'paused',
] as const;

/** A Stripe subscription status. */
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

/** Every entitlement state. */
export const ENTITLEMENT_STATES = [
  'entitled',
  'grace',
  'lapsed',
  'none',
] as const;

/** Whether an org may do work, derived on the server from its subscription. */
export type EntitlementState = (typeof ENTITLEMENT_STATES)[number];

/** Every limit kind. */
export const LIMIT_KINDS = ['hard', 'queue', 'overage'] as const;

/**
 * How a limit is enforced: `hard` refuses past it, `queue` is a concurrency
 * ceiling, and `overage` never refuses and bills the excess.
 */
export type LimitKind = (typeof LIMIT_KINDS)[number];

/** Where an org's plan comes from: a Stripe subscription or a comp grant. */
export type BillingSource = 'stripe' | 'comp';

/** One limit on a plan. */
export interface LimitView {
  /** The meter the limit applies to, such as `tf.runs`. */
  meter: string;
  /** How the limit is enforced. */
  kind: LimitKind;
  /** The units included per billing period, or concurrently for `queue`. */
  included: number;
}

/** One plan an org can be on. */
export interface PlanView {
  /** The Stripe price lookup key, `<product>_<plan>_<interval>`. */
  lookupKey: string;
  /** The display name. */
  name: string;
  /** The feature keys the plan includes. */
  features: readonly string[];
  /** The plan's limits. */
  limits: readonly LimitView[];
  /**
   * True for a $0 plan an org is on without a subscription. Absent from the
   * wire means false.
   */
  isFree: boolean;
}

/** Usage of one meter in the current billing period. */
export interface UsageView {
  /** The meter, such as `tf.runs`. */
  meter: string;
  /** Units used so far this period. */
  used: number;
  /** Units included, or null when the plan does not limit the meter. */
  included: number | null;
  /** When the period ends, as an ISO 8601 string. */
  periodEnd: string;
}

/** An org's billing, as `GET /orgs/{org_id}/billing` reports it. */
export interface BillingSummary {
  /** Whether the org may do work. */
  state: EntitlementState;
  /** The subscription status, or null with no subscription. */
  status: SubscriptionStatus | null;
  /** The org's plan, or null with none. */
  plan: PlanView | null;
  /** The subscription quantity, such as seats. */
  quantity: number;
  /** When the trial ends, as an ISO 8601 string, or null. */
  trialEnd: string | null;
  /** When the current period ends, as an ISO 8601 string, or null. */
  currentPeriodEnd: string | null;
  /** When a past-due org's grace ends, as an ISO 8601 string, or null. */
  graceEndsAt: string | null;
  /** Where the plan comes from. */
  source: BillingSource;
  /** Usage per meter this period. */
  usage: readonly UsageView[];
}

/**
 * What the status banner shows: the entitlement state, with `entitled` split
 * into `trialing` and `active`, and a comp grant and a free plan called out.
 */
export type BillingDisplayState =
  'free' | 'comp' | 'trialing' | 'active' | 'grace' | 'lapsed' | 'none';

/**
 * Where a meter stands against its limit: `unlimited` with no limit, `within`
 * under it, `reached` at it, and `over` past it.
 */
export type UsageLimitState = 'unlimited' | 'within' | 'reached' | 'over';

/** A response body that does not match the shared billing contract. */
export class BillingResponseError extends Error {
  /** The body that failed validation. */
  readonly body: unknown;

  /**
   * @param message - What was wrong with the body.
   * @param body - The body that failed validation.
   */
  constructor(message: string, body: unknown) {
    super(message);
    this.name = 'BillingResponseError';
    this.body = body;
  }
}

/**
 * Narrows an unknown value to a plain object whose fields can be read.
 *
 * @param value - The value to check.
 * @returns True for a non-null, non-array object.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Narrows an unknown value to a non-negative whole number.
 *
 * @param value - The value to check.
 * @returns True for a finite integer of zero or more.
 */
function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/**
 * Narrows an unknown value to a {@link SubscriptionStatus}.
 *
 * @param value - The value to check.
 * @returns True for a known status.
 */
function isSubscriptionStatus(value: unknown): value is SubscriptionStatus {
  return SUBSCRIPTION_STATUSES.some((status) => status === value);
}

/**
 * Narrows an unknown value to an {@link EntitlementState}.
 *
 * @param value - The value to check.
 * @returns True for a known state.
 */
function isEntitlementState(value: unknown): value is EntitlementState {
  return ENTITLEMENT_STATES.some((state) => state === value);
}

/**
 * Narrows an unknown value to a {@link LimitKind}.
 *
 * @param value - The value to check.
 * @returns True for a known kind.
 */
function isLimitKind(value: unknown): value is LimitKind {
  return LIMIT_KINDS.some((kind) => kind === value);
}

/**
 * Reads a nullable string field.
 *
 * @param body - The object holding the field.
 * @param key - The wire field name.
 * @returns The string, or null when the field is null or absent.
 * @throws BillingResponseError when the field holds anything else.
 */
function nullableString(
  body: Record<string, unknown>,
  key: string
): string | null {
  const value = body[key];
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== 'string') {
    throw new BillingResponseError(`${key} must be a string or null.`, body);
  }
  return value;
}

/**
 * Reads an array field.
 *
 * @param body - The object holding the field.
 * @param key - The wire field name.
 * @returns The array's elements, unvalidated.
 * @throws BillingResponseError when the field is not an array.
 */
function arrayField(
  body: Record<string, unknown>,
  key: string
): readonly unknown[] {
  const value = body[key];
  if (!Array.isArray(value)) {
    throw new BillingResponseError(`${key} must be an array.`, body);
  }
  const entries: readonly unknown[] = value;
  return entries;
}

/**
 * Validates one wire limit.
 *
 * @param body - The snake case limit.
 * @returns The validated limit.
 * @throws BillingResponseError when the limit breaks the contract.
 */
function parseLimitView(body: unknown): LimitView {
  if (!isRecord(body)) {
    throw new BillingResponseError('A limit must be an object.', body);
  }
  const meter = body['meter'];
  const kind = body['kind'];
  const included = body['included'];
  if (typeof meter !== 'string' || !isLimitKind(kind) || !isCount(included)) {
    throw new BillingResponseError(
      'A limit needs a meter, a known kind and a whole included count.',
      body
    );
  }
  return { meter, kind, included };
}

/**
 * Validates one wire plan and maps it to {@link PlanView}.
 *
 * @param body - The snake case plan.
 * @returns The validated plan.
 * @throws BillingResponseError when the plan breaks the contract.
 */
export function parsePlanView(body: unknown): PlanView {
  if (!isRecord(body)) {
    throw new BillingResponseError('A plan must be an object.', body);
  }
  const lookupKey = body['lookup_key'];
  const name = body['name'];
  const isFree = body['is_free'];
  if (typeof lookupKey !== 'string' || typeof name !== 'string') {
    throw new BillingResponseError(
      'A plan needs a string lookup_key and name.',
      body
    );
  }
  if (isFree !== undefined && typeof isFree !== 'boolean') {
    throw new BillingResponseError('is_free must be a boolean.', body);
  }
  const features = arrayField(body, 'features');
  if (!features.every((feature) => typeof feature === 'string')) {
    throw new BillingResponseError('Plan features must be strings.', body);
  }
  return {
    lookupKey,
    name,
    features: features.filter((feature) => typeof feature === 'string'),
    limits: arrayField(body, 'limits').map(parseLimitView),
    isFree: isFree === true,
  };
}

/**
 * Validates one wire usage line.
 *
 * @param body - The snake case usage line.
 * @returns The validated usage.
 * @throws BillingResponseError when the line breaks the contract.
 */
function parseUsageView(body: unknown): UsageView {
  if (!isRecord(body)) {
    throw new BillingResponseError('A usage line must be an object.', body);
  }
  const meter = body['meter'];
  const used = body['used'];
  const included = body['included'];
  const periodEnd = body['period_end'];
  if (
    typeof meter !== 'string' ||
    !isCount(used) ||
    !(included === null || isCount(included)) ||
    typeof periodEnd !== 'string'
  ) {
    throw new BillingResponseError(
      'A usage line needs a meter, whole used and included counts, and a period_end.',
      body
    );
  }
  return { meter, used, included, periodEnd };
}

/**
 * Validates the `GET /orgs/{org_id}/billing` body.
 *
 * @param body - The parsed JSON response, snake case.
 * @returns The validated summary.
 * @throws BillingResponseError when the body breaks the contract.
 */
export function parseBillingSummary(body: unknown): BillingSummary {
  if (!isRecord(body)) {
    throw new BillingResponseError(
      'A billing summary must be an object.',
      body
    );
  }
  const state = body['state'];
  const status = body['status'] ?? null;
  const plan = body['plan'] ?? null;
  const quantity = body['quantity'];
  const source = body['source'];
  if (!isEntitlementState(state)) {
    throw new BillingResponseError('Unknown entitlement state.', body);
  }
  if (status !== null && !isSubscriptionStatus(status)) {
    throw new BillingResponseError('Unknown subscription status.', body);
  }
  if (!isCount(quantity)) {
    throw new BillingResponseError('quantity must be a whole number.', body);
  }
  if (source !== 'stripe' && source !== 'comp') {
    throw new BillingResponseError('source must be stripe or comp.', body);
  }
  return {
    state,
    status,
    plan: plan === null ? null : parsePlanView(plan),
    quantity,
    trialEnd: nullableString(body, 'trial_end'),
    currentPeriodEnd: nullableString(body, 'current_period_end'),
    graceEndsAt: nullableString(body, 'grace_ends_at'),
    source,
    usage: arrayField(body, 'usage').map(parseUsageView),
  };
}

/**
 * Validates a `{url}` session response and checks the URL is safe to send the
 * browser to.
 *
 * @param body - The parsed JSON response.
 * @returns The absolute `https` URL.
 * @throws BillingResponseError when the body has no `https` URL.
 */
export function parseSessionUrl(body: unknown): string {
  if (!isRecord(body)) {
    throw new BillingResponseError(
      'A session response must be an object.',
      body
    );
  }
  const url = body['url'];
  if (typeof url !== 'string' || !URL.canParse(url)) {
    throw new BillingResponseError('A session response needs a url.', body);
  }
  if (new URL(url).protocol !== 'https:') {
    throw new BillingResponseError('A session url must use https.', body);
  }
  return url;
}

/**
 * Picks what the status banner shows for a summary. A comp grant and a free
 * plan come first, so neither is ever shown as lapsed.
 *
 * @param summary - The org's billing.
 * @returns The display state.
 */
export function billingDisplayState(
  summary: BillingSummary
): BillingDisplayState {
  if (summary.source === 'comp') {
    return 'comp';
  }
  if (summary.plan?.isFree === true) {
    return 'free';
  }
  switch (summary.state) {
    case 'entitled':
      return summary.status === 'trialing' ? 'trialing' : 'active';
    case 'grace':
    case 'lapsed':
    case 'none':
      return summary.state;
  }
}

/**
 * Where one meter stands against its included units.
 *
 * @param usage - The meter's usage this period.
 * @returns The limit state.
 */
export function usageLimitState(usage: UsageView): UsageLimitState {
  if (usage.included === null) {
    return 'unlimited';
  }
  if (usage.used > usage.included) {
    return 'over';
  }
  return usage.used === usage.included ? 'reached' : 'within';
}
