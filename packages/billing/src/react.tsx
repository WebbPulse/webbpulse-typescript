/**
 * React bindings for an org's billing settings: the summary hook, the plan
 * picker, the status banner, usage meters, and the Checkout and portal
 * buttons. Every default string is neutral; products pass their own copy.
 * Must render inside `OrgProvider` from `@webbpulse/tenancy/react`; wrap the
 * tree in {@link BillingProvider} when the product mounts its org routes
 * under a path prefix such as `/v1`.
 */

import type { OrgId } from '@webbpulse/tenancy';
import { RequirePermission, useOrgClient } from '@webbpulse/tenancy/react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';

import {
  createCheckoutSession,
  createPortalSession,
  fetchBillingSummary,
  type BillingPathOptions,
} from './api.js';
import {
  billingDisplayState,
  usageLimitState,
  type BillingDisplayState,
  type BillingSummary,
  type LimitKind,
  type LimitView,
  type PlanView,
  type UsageView,
} from './summary.js';

/** What {@link useBilling} returns. */
export interface UseBillingResult {
  /** The validated summary, or undefined until it loads or after a failure. */
  summary: BillingSummary | undefined;
  /** Why the last load failed, or undefined. */
  error: Error | undefined;
  /** Re-reads the summary, such as after returning from Checkout. */
  refresh: () => void;
}

/**
 * Normalises anything thrown into an `Error`.
 *
 * @param error - The thrown value.
 * @returns The value itself when it is an `Error`, otherwise a wrapper.
 */
function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

const BillingContext = createContext<string>('');

/** Props for {@link BillingProvider}. */
export interface BillingProviderProps {
  /**
   * The API path prefix the org billing routes sit under, such as `/v1`.
   * Defaults to `''`.
   */
  basePath?: string;
  children: ReactNode;
}

/**
 * Sets the API path prefix every billing hook and button below it calls,
 * so a product that serves `/v1/orgs/{org_id}/billing` does not thread a
 * prop through each one. Without it the prefix is `''`.
 *
 * @param props - See {@link BillingProviderProps}.
 * @returns The provider.
 */
export function BillingProvider({
  basePath = '',
  children,
}: BillingProviderProps): ReactElement {
  return (
    <BillingContext.Provider value={basePath}>
      {children}
    </BillingContext.Provider>
  );
}

/**
 * The path options from the nearest {@link BillingProvider}.
 *
 * @returns The provider's `basePath`, or `''` outside one.
 */
function useBillingPathOptions(): BillingPathOptions {
  const basePath = useContext(BillingContext);
  return useMemo(() => ({ basePath }), [basePath]);
}

/**
 * Loads an org's billing summary from `GET <basePath>/orgs/{org_id}/billing`
 * through the `OrgProvider`'s client, with the prefix from
 * {@link BillingProvider}. The last summary stays in place while a refresh
 * is in flight.
 *
 * @param orgId - The org.
 * @returns See {@link UseBillingResult}.
 * @throws Error outside an `OrgProvider`.
 */
export function useBilling(orgId: OrgId): UseBillingResult {
  const client = useOrgClient();
  const pathOptions = useBillingPathOptions();
  const [summary, setSummary] = useState<BillingSummary | undefined>();
  const [error, setError] = useState<Error | undefined>();
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetchBillingSummary(client, orgId, {
      ...pathOptions,
      signal: controller.signal,
    }).then(
      (next) => {
        if (!controller.signal.aborted) {
          setSummary(next);
          setError(undefined);
        }
      },
      (failure: unknown) => {
        if (!controller.signal.aborted) {
          setSummary(undefined);
          setError(toError(failure));
        }
      }
    );
    return () => {
      controller.abort();
    };
  }, [client, orgId, pathOptions, generation]);

  const refresh = useCallback(() => {
    setGeneration((value) => value + 1);
  }, []);

  return { summary, error, refresh };
}

/**
 * Sends the browser to a URL.
 *
 * @param url - The absolute URL.
 */
function assignLocation(url: string): void {
  globalThis.location.assign(url);
}

/** Props shared by {@link CheckoutButton} and {@link ManageBillingButton}. */
interface SessionButtonProps {
  /** The org whose billing the button acts on. */
  orgId: OrgId;
  /** The button's content. */
  children?: ReactNode;
  /** A class on the button. */
  className?: string;
  /** Called when the session cannot be created. */
  onError?: (error: Error) => void;
  /** Sends the browser to the session URL. Defaults to `location.assign`. */
  redirect?: (url: string) => void;
}

/** Props for {@link CheckoutButton}. */
export interface CheckoutButtonProps extends SessionButtonProps {
  /** The Stripe price lookup key to subscribe to. */
  lookupKey: string;
  /** The subscription quantity. Defaults to 1. */
  quantity?: number;
}

/** Props for {@link ManageBillingButton}. */
export type ManageBillingButtonProps = SessionButtonProps;

/** Props for {@link SessionButton}. */
interface SessionButtonInnerProps {
  createSession: () => Promise<string>;
  label: ReactNode;
  className: string | undefined;
  onError: ((error: Error) => void) | undefined;
  redirect: (url: string) => void;
  kind: 'checkout' | 'portal';
}

/**
 * A button that creates a billing session and sends the browser to it,
 * disabled while the request is in flight.
 *
 * @param props - See {@link SessionButtonInnerProps}.
 * @returns The button.
 */
function SessionButton({
  createSession,
  label,
  className,
  onError,
  redirect,
  kind,
}: SessionButtonInnerProps): ReactElement {
  const [pending, setPending] = useState(false);
  const onClick = useCallback(() => {
    setPending(true);
    createSession().then(
      (url) => {
        redirect(url);
      },
      (failure: unknown) => {
        setPending(false);
        onError?.(toError(failure));
      }
    );
  }, [createSession, onError, redirect]);
  return (
    <button
      type="button"
      className={className}
      data-billing-action={kind}
      disabled={pending}
      aria-busy={pending}
      onClick={onClick}
    >
      {label}
    </button>
  );
}

/**
 * Opens Stripe Checkout for a plan through
 * `POST <basePath>/orgs/{org_id}/billing/checkout-session`. Renders nothing unless the
 * user holds `billing:manage` in the org.
 *
 * @param props - See {@link CheckoutButtonProps}.
 * @returns The button, or nothing.
 */
export function CheckoutButton({
  orgId,
  lookupKey,
  quantity,
  children = 'Subscribe',
  className,
  onError,
  redirect = assignLocation,
}: CheckoutButtonProps): ReactElement {
  const client = useOrgClient();
  const pathOptions = useBillingPathOptions();
  const createSession = useCallback(
    () =>
      createCheckoutSession(
        client,
        orgId,
        {
          lookupKey,
          ...(quantity === undefined ? {} : { quantity }),
        },
        pathOptions
      ),
    [client, orgId, lookupKey, quantity, pathOptions]
  );
  return (
    <RequirePermission permission="billing:manage" orgId={orgId}>
      <SessionButton
        createSession={createSession}
        label={children}
        className={className}
        onError={onError}
        redirect={redirect}
        kind="checkout"
      />
    </RequirePermission>
  );
}

/**
 * Opens the Stripe customer portal through
 * `POST <basePath>/orgs/{org_id}/billing/portal-session`. Renders nothing unless the
 * user holds `billing:manage` in the org.
 *
 * @param props - See {@link ManageBillingButtonProps}.
 * @returns The button, or nothing.
 */
export function ManageBillingButton({
  orgId,
  children = 'Manage billing',
  className,
  onError,
  redirect = assignLocation,
}: ManageBillingButtonProps): ReactElement {
  const client = useOrgClient();
  const pathOptions = useBillingPathOptions();
  const createSession = useCallback(
    () => createPortalSession(client, orgId, pathOptions),
    [client, orgId, pathOptions]
  );
  return (
    <RequirePermission permission="billing:manage" orgId={orgId}>
      <SessionButton
        createSession={createSession}
        label={children}
        className={className}
        onError={onError}
        redirect={redirect}
        kind="portal"
      />
    </RequirePermission>
  );
}

/** Copy for {@link PlanPicker}. */
export interface PlanPickerMessages {
  /** Marks the org's current plan. */
  current: ReactNode;
  /** The select button on another plan. */
  select: (plan: PlanView) => ReactNode;
  /** Describes one limit. */
  limit: (limit: LimitView) => ReactNode;
}

const DEFAULT_PLAN_PICKER_MESSAGES: PlanPickerMessages = {
  current: 'Current plan',
  select: (plan) => `Choose ${plan.name}`,
  limit: (limit) => `${String(limit.included)} ${limit.meter}`,
};

/** Props for {@link PlanPicker}. */
export interface PlanPickerProps {
  /** The plans to offer, in display order. */
  plans: readonly PlanView[];
  /** The lookup key of the org's current plan. */
  current?: string | undefined;
  /** Called when the user picks a plan. */
  onSelect?: (lookupKey: string) => void;
  /**
   * When set, each paid plan other than the current one offers a
   * {@link CheckoutButton} for this org instead of calling `onSelect`.
   */
  orgId?: OrgId;
  /** Overrides any of the default strings. */
  messages?: Partial<PlanPickerMessages>;
  /** A class on the list. */
  className?: string;
}

/**
 * Lists plans with their features and limits, marks the current one, and
 * offers the others. Unstyled: products style it through `className` and the
 * `data-plan`, `data-current` and `data-free` attributes.
 *
 * @param props - See {@link PlanPickerProps}.
 * @returns The list.
 */
export function PlanPicker({
  plans,
  current,
  onSelect,
  orgId,
  messages,
  className,
}: PlanPickerProps): ReactElement {
  const copy = { ...DEFAULT_PLAN_PICKER_MESSAGES, ...messages };
  return (
    <ul data-plan-picker="" className={className}>
      {plans.map((plan) => {
        const isCurrent = plan.lookupKey === current;
        return (
          <li
            key={plan.lookupKey}
            data-plan={plan.lookupKey}
            data-current={isCurrent ? '' : undefined}
            data-free={plan.isFree ? '' : undefined}
          >
            <span>{plan.name}</span>
            {plan.features.length === 0 ? null : (
              <ul>
                {plan.features.map((feature) => (
                  <li key={feature}>{feature}</li>
                ))}
              </ul>
            )}
            {plan.limits.length === 0 ? null : (
              <ul>
                {plan.limits.map((limit) => (
                  <li key={limit.meter}>{copy.limit(limit)}</li>
                ))}
              </ul>
            )}
            <PlanAction
              plan={plan}
              isCurrent={isCurrent}
              orgId={orgId}
              onSelect={onSelect}
              copy={copy}
            />
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The action under one plan: a current marker, a Checkout button, or a select
 * button.
 *
 * @param props - The plan, whether it is current, and how to act on it.
 * @returns The action, or nothing.
 */
function PlanAction({
  plan,
  isCurrent,
  orgId,
  onSelect,
  copy,
}: {
  plan: PlanView;
  isCurrent: boolean;
  orgId: OrgId | undefined;
  onSelect: ((lookupKey: string) => void) | undefined;
  copy: PlanPickerMessages;
}): ReactElement {
  if (isCurrent) {
    return <span aria-current="true">{copy.current}</span>;
  }
  if (orgId !== undefined && !plan.isFree) {
    return (
      <CheckoutButton orgId={orgId} lookupKey={plan.lookupKey}>
        {copy.select(plan)}
      </CheckoutButton>
    );
  }
  if (onSelect === undefined) {
    return <></>;
  }
  return (
    <button
      type="button"
      onClick={() => {
        onSelect(plan.lookupKey);
      }}
    >
      {copy.select(plan)}
    </button>
  );
}

/** Copy for {@link BillingStatusBanner}, one entry per display state. */
export type BillingStatusMessages = Record<
  BillingDisplayState,
  (summary: BillingSummary, formatDate: (iso: string) => string) => ReactNode
>;

/**
 * Formats an ISO 8601 timestamp as a medium date in the browser's locale.
 *
 * @param iso - The timestamp.
 * @returns The formatted date.
 */
function defaultFormatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });
}

const DEFAULT_STATUS_MESSAGES: BillingStatusMessages = {
  free: (summary) =>
    summary.plan === null ? 'Free plan.' : `${summary.plan.name} plan.`,
  comp: () => 'Complimentary plan.',
  trialing: (summary, formatDate) =>
    summary.trialEnd === null
      ? 'Trial active.'
      : `Trial ends ${formatDate(summary.trialEnd)}.`,
  active: () => null,
  grace: (summary, formatDate) =>
    summary.graceEndsAt === null
      ? 'Payment failed. Update the payment method.'
      : `Payment failed. Update the payment method by ${formatDate(summary.graceEndsAt)}.`,
  lapsed: () => 'Subscription lapsed. The organization is read only.',
  none: () => 'No active subscription.',
};

/** Props for {@link BillingStatusBanner}. */
export interface BillingStatusBannerProps {
  /** The org's billing. */
  summary: BillingSummary;
  /**
   * The org, which turns on the banner's action: an upgrade in the free and
   * none states (with `upgradeLookupKey`), and the portal in grace and lapsed.
   */
  orgId?: OrgId;
  /** The plan the free and none states offer through Checkout. */
  upgradeLookupKey?: string;
  /** The upgrade button's content. Defaults to `Upgrade`. */
  upgradeLabel?: ReactNode;
  /** Overrides any of the default strings. */
  messages?: Partial<BillingStatusMessages>;
  /** Formats the dates in the default strings. */
  formatDate?: (iso: string) => string;
  /** A class on the banner. */
  className?: string;
}

/**
 * Says where an org's billing stands: trialing, past due in grace, lapsed,
 * comp, free, or no subscription. An active subscription renders nothing by
 * default. Grace and lapsed are alerts; the rest are status messages.
 *
 * @param props - See {@link BillingStatusBannerProps}.
 * @returns The banner, or nothing.
 */
export function BillingStatusBanner({
  summary,
  orgId,
  upgradeLookupKey,
  upgradeLabel = 'Upgrade',
  messages,
  formatDate = defaultFormatDate,
  className,
}: BillingStatusBannerProps): ReactElement {
  const state = billingDisplayState(summary);
  const message = { ...DEFAULT_STATUS_MESSAGES, ...messages }[state](
    summary,
    formatDate
  );
  if (message === null || message === undefined) {
    return <></>;
  }
  const urgent = state === 'grace' || state === 'lapsed';
  const offersUpgrade =
    (state === 'free' || state === 'none') &&
    orgId !== undefined &&
    upgradeLookupKey !== undefined;
  return (
    <div
      role={urgent ? 'alert' : 'status'}
      data-billing-state={state}
      className={className}
    >
      <span>{message}</span>
      {offersUpgrade ? (
        <CheckoutButton orgId={orgId} lookupKey={upgradeLookupKey}>
          {upgradeLabel}
        </CheckoutButton>
      ) : null}
      {urgent && orgId !== undefined ? (
        <ManageBillingButton orgId={orgId} />
      ) : null}
    </div>
  );
}

/** Copy for {@link UsageMeters}. */
export interface UsageMetersMessages {
  /** The meter's display name. */
  meter: (meter: string) => ReactNode;
  /** The usage figure. */
  amount: (usage: UsageView) => ReactNode;
  /** Shown when a hard limit is reached or passed. */
  limitReached: (usage: UsageView) => ReactNode;
  /** Shown when an overage limit is passed. */
  overage: (usage: UsageView) => ReactNode;
}

const DEFAULT_USAGE_MESSAGES: UsageMetersMessages = {
  meter: (meter) => meter,
  amount: (usage) =>
    usage.included === null
      ? String(usage.used)
      : `${String(usage.used)} / ${String(usage.included)}`,
  limitReached: () => 'Limit reached',
  overage: () => 'Over the included amount',
};

/** Props for {@link UsageMeters}. */
export interface UsageMetersProps {
  /** Usage per meter this period. */
  usage: readonly UsageView[];
  /**
   * The plan's limits, which say how each meter is enforced. A meter with no
   * matching limit is treated as `hard`.
   */
  limits?: readonly LimitView[] | undefined;
  /** Overrides any of the default strings. */
  messages?: Partial<UsageMetersMessages>;
  /** A class on the list. */
  className?: string;
}

/**
 * One meter per usage line, against its included units. A hard limit reached
 * or passed is an alert. Unstyled: products style it through `className` and
 * the `data-meter` and `data-limit-state` attributes.
 *
 * @param props - See {@link UsageMetersProps}.
 * @returns The list.
 */
export function UsageMeters({
  usage,
  limits = [],
  messages,
  className,
}: UsageMetersProps): ReactElement {
  const copy = { ...DEFAULT_USAGE_MESSAGES, ...messages };
  return (
    <ul data-usage-meters="" className={className}>
      {usage.map((line) => {
        const state = usageLimitState(line);
        const kind: LimitKind =
          limits.find((limit) => limit.meter === line.meter)?.kind ?? 'hard';
        const atHardLimit =
          kind === 'hard' && (state === 'reached' || state === 'over');
        return (
          <li
            key={line.meter}
            data-meter={line.meter}
            data-limit-state={state}
            data-limit-kind={kind}
          >
            <span>{copy.meter(line.meter)}</span>
            {line.included === null ? null : (
              <div
                role="meter"
                aria-label={line.meter}
                aria-valuemin={0}
                aria-valuemax={line.included}
                aria-valuenow={Math.min(line.used, line.included)}
              />
            )}
            <span>{copy.amount(line)}</span>
            {atHardLimit ? (
              <span role="alert">{copy.limitReached(line)}</span>
            ) : null}
            {kind === 'overage' && state === 'over' ? (
              <span>{copy.overage(line)}</span>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
