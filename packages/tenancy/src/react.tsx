/**
 * React bindings: the current org in context, switching between the user's
 * orgs, rendering gated on permissions, and the org deletion dialog. A separate entry point so the core
 * stays framework free.
 */

import type { ApiClient } from '@webbpulse/api-client';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactElement,
  type ReactNode,
} from 'react';

import {
  deleteOrg,
  ERASURE_COMMITMENT,
  type OrgDeletionReceipt,
} from './deletion.js';
import { fetchMyOrgs, isOrgId, type OrgId, type OrgSummary } from './orgs.js';
import { canInOrg, type OrgPermission, type OrgRole } from './roles.js';

/** The default `localStorage` key that remembers the last org. */
export const DEFAULT_ORG_STORAGE_KEY = 'webbpulse.tenancy.org';

/** What {@link useOrg} returns. */
export interface OrgContextValue {
  /** The org the user is working in. */
  org: OrgSummary;
  /** Every org the user can switch to, in the server's order. */
  orgs: readonly OrgSummary[];
  /** Makes another of the user's orgs current. An unknown id is ignored. */
  switchOrg: (id: OrgId) => void;
  /**
   * Re-reads `GET /me/orgs`. Call it after an org-scoped call answers 404: an
   * org the user lost access to drops out and the next one becomes current.
   */
  refresh: () => void;
}

interface OrgProviderValue extends OrgContextValue {
  client: ApiClient;
}

const OrgContext = createContext<OrgProviderValue | null>(null);

/** Props for {@link OrgProvider}. */
export interface OrgProviderProps {
  /** The product's API client. Org-scoped hooks in other packages reuse it. */
  client: ApiClient;
  children: ReactNode;
  /** The `localStorage` key for the last org. Defaults to {@link DEFAULT_ORG_STORAGE_KEY}. */
  storageKey?: string;
  /** The org list path. Defaults to `/me/orgs`. */
  path?: string;
  /** Rendered until the first org list arrives. */
  loading?: ReactNode;
  /** Rendered when the user belongs to no usable org. */
  empty?: ReactNode;
  /** Rendered when the org list cannot be read. */
  renderError?: (error: Error, retry: () => void) => ReactNode;
}

type LoadState =
  | { phase: 'loading' }
  | { phase: 'error'; error: Error }
  | { phase: 'ready'; orgs: readonly OrgSummary[] };

/**
 * Whether an org can be made current. An org being deleted cannot.
 *
 * @param org - The org to check.
 * @returns True for every status except `deleting` and `deleted`.
 */
function isSelectable(org: OrgSummary): boolean {
  return org.status !== 'deleting' && org.status !== 'deleted';
}

/**
 * Picks the current org: the preferred one when the user can still use it,
 * otherwise the first selectable org.
 *
 * @param orgs - The user's orgs.
 * @param preferred - The remembered or requested org id, if any.
 * @returns The org to make current, or undefined when none is selectable.
 */
export function chooseOrg(
  orgs: readonly OrgSummary[],
  preferred: string | null
): OrgSummary | undefined {
  const selectable = orgs.filter(isSelectable);
  return selectable.find((org) => org.orgId === preferred) ?? selectable.at(0);
}

/**
 * Reads a remembered org id, tolerating a browser with storage disabled.
 *
 * @param key - The storage key.
 * @returns The stored value, or null.
 */
function readStoredOrg(key: string): string | null {
  try {
    return globalThis.localStorage.getItem(key);
  } catch {
    return null;
  }
}

/**
 * Remembers the current org id, tolerating a browser with storage disabled.
 *
 * @param key - The storage key.
 * @param orgId - The org to remember.
 */
function writeStoredOrg(key: string, orgId: OrgId): void {
  try {
    globalThis.localStorage.setItem(key, orgId);
  } catch {
    return;
  }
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

/**
 * Loads the signed-in user's orgs from `GET /me/orgs`, picks the current one
 * (the last one used, remembered in `localStorage`), and puts it in context.
 * Children render only once an org is current, so {@link useOrg} never sees
 * an empty state.
 *
 * @param props - See {@link OrgProviderProps}.
 * @returns The provider, or the loading, empty or error fallback.
 */
export function OrgProvider({
  client,
  children,
  storageKey = DEFAULT_ORG_STORAGE_KEY,
  path,
  loading = null,
  empty = null,
  renderError,
}: OrgProviderProps): ReactElement {
  const [state, setState] = useState<LoadState>({ phase: 'loading' });
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    readStoredOrg(storageKey)
  );
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetchMyOrgs(client, {
      ...(path === undefined ? {} : { path }),
      signal: controller.signal,
    }).then(
      (orgs) => {
        if (!controller.signal.aborted) {
          setState({ phase: 'ready', orgs });
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setState({ phase: 'error', error: toError(error) });
        }
      }
    );
    return () => {
      controller.abort();
    };
  }, [client, path, generation]);

  const orgs = state.phase === 'ready' ? state.orgs : undefined;
  const current = orgs === undefined ? undefined : chooseOrg(orgs, selectedId);

  useEffect(() => {
    if (current !== undefined) {
      writeStoredOrg(storageKey, current.orgId);
    }
  }, [current, storageKey]);

  const refresh = useCallback(() => {
    setGeneration((value) => value + 1);
  }, []);

  const switchOrg = useCallback(
    (id: OrgId) => {
      if (orgs?.some((org) => org.orgId === id && isSelectable(org)) === true) {
        setSelectedId(id);
      }
    },
    [orgs]
  );

  const value = useMemo<OrgProviderValue | null>(
    () =>
      orgs === undefined || current === undefined
        ? null
        : { client, org: current, orgs, switchOrg, refresh },
    [client, current, orgs, switchOrg, refresh]
  );

  if (state.phase === 'loading') {
    return <>{loading}</>;
  }
  if (state.phase === 'error') {
    return <>{renderError?.(state.error, refresh) ?? null}</>;
  }
  if (value === null) {
    return <>{empty}</>;
  }
  return <OrgContext.Provider value={value}>{children}</OrgContext.Provider>;
}

/**
 * Reads the provider's value.
 *
 * @param hook - The calling hook's name, for the error message.
 * @returns The provider's value.
 * @throws Error outside an {@link OrgProvider}.
 */
function useOrgProviderValue(hook: string): OrgProviderValue {
  const value = useContext(OrgContext);
  if (value === null) {
    throw new Error(`${hook} must be used within an OrgProvider.`);
  }
  return value;
}

/**
 * The current org, the user's other orgs, and the switch between them.
 *
 * @returns See {@link OrgContextValue}.
 * @throws Error outside an {@link OrgProvider}.
 */
export function useOrg(): OrgContextValue {
  const { org, orgs, switchOrg, refresh } = useOrgProviderValue('useOrg');
  return useMemo(
    () => ({ org, orgs, switchOrg, refresh }),
    [org, orgs, switchOrg, refresh]
  );
}

/**
 * The API client given to {@link OrgProvider}, for org-scoped hooks in other
 * packages.
 *
 * @returns The provider's client.
 * @throws Error outside an {@link OrgProvider}.
 */
export function useOrgClient(): ApiClient {
  return useOrgProviderValue('useOrgClient').client;
}

/**
 * The user's role in the current org. Prefer {@link usePermission} for gating.
 *
 * @returns The current role.
 * @throws Error outside an {@link OrgProvider}.
 */
export function useRole(): OrgRole {
  return useOrgProviderValue('useRole').org.role;
}

/**
 * Whether the user may do something in an org right now, taking the org's
 * status into account.
 *
 * @param permission - The permission the action needs.
 * @param orgId - The org to check. Defaults to the current org; an org the
 *   user does not belong to is always false.
 * @returns True when the API would accept the action.
 * @throws Error outside an {@link OrgProvider}.
 */
export function usePermission(
  permission: OrgPermission,
  orgId?: OrgId
): boolean {
  const { org, orgs } = useOrgProviderValue('usePermission');
  const target =
    orgId === undefined ? org : orgs.find((entry) => entry.orgId === orgId);
  return target !== undefined && canInOrg(target, permission);
}

/** Props for {@link RequirePermission}. */
export interface RequirePermissionProps {
  /** The permission the children need. */
  permission: OrgPermission;
  /** The org to check. Defaults to the current org. */
  orgId?: OrgId;
  /** Rendered instead of the children when the permission is missing. */
  fallback?: ReactNode;
  children: ReactNode;
}

/**
 * Renders its children only when the user holds a permission in the org.
 *
 * @param props - See {@link RequirePermissionProps}.
 * @returns The children, or the fallback.
 */
export function RequirePermission({
  permission,
  orgId,
  fallback = null,
  children,
}: RequirePermissionProps): ReactElement {
  const allowed = usePermission(permission, orgId);
  return <>{allowed ? children : fallback}</>;
}

/** Props for {@link OrgSwitcher}. */
export interface OrgSwitcherProps {
  /** Shows a create button that calls this. */
  onCreateOrg?: () => void;
  /** The select's accessible name. Defaults to `Organization`. */
  label?: string;
  /** The create button's content. Defaults to `New organization`. */
  createOrgLabel?: ReactNode;
  /** A class on the wrapping element. */
  className?: string;
}

/**
 * A select of the user's orgs that switches the current one, with an optional
 * create button. Unstyled: products style it through `className` and the
 * `data-org-switcher` attribute.
 *
 * @param props - See {@link OrgSwitcherProps}.
 * @returns The switcher.
 */
export function OrgSwitcher({
  onCreateOrg,
  label = 'Organization',
  createOrgLabel = 'New organization',
  className,
}: OrgSwitcherProps): ReactElement {
  const { org, orgs, switchOrg } = useOrg();
  const onChange = useCallback(
    (event: ChangeEvent<HTMLSelectElement>) => {
      const next = event.target.value;
      if (isOrgId(next)) {
        switchOrg(next);
      }
    },
    [switchOrg]
  );
  return (
    <div data-org-switcher="" className={className}>
      <select aria-label={label} value={org.orgId} onChange={onChange}>
        {orgs.filter(isSelectable).map((entry) => (
          <option key={entry.orgId} value={entry.orgId}>
            {entry.name}
          </option>
        ))}
      </select>
      {onCreateOrg === undefined ? null : (
        <button type="button" onClick={onCreateOrg}>
          {createOrgLabel}
        </button>
      )}
    </div>
  );
}

/** Props for {@link DeleteOrgDialog}. */
export interface DeleteOrgDialogProps {
  /** The org to delete. */
  org: OrgSummary;
  /** Called with the validated receipt once the org is deleted. */
  onDeleted: (receipt: OrgDeletionReceipt) => void;
  /** The heading. Defaults to `Delete organization`. */
  title?: ReactNode;
  /** The instruction above the slug input. Defaults to `Type <slug> to confirm.` */
  confirmPrompt?: (slug: string) => ReactNode;
  /** The slug input's accessible name. Defaults to `Organization slug`. */
  confirmInputLabel?: string;
  /** The delete button's content. Defaults to `Delete organization`. */
  deleteLabel?: ReactNode;
  /** The delete button's content while the request runs. Defaults to `Deleting…`. */
  deletingLabel?: ReactNode;
  /** Shown when the request fails. Defaults to `The organization could not be deleted.` */
  errorMessage?: ReactNode;
  /** Renders the receipt once the org is deleted. Defaults to both timestamps. */
  renderReceipt?: (receipt: OrgDeletionReceipt) => ReactNode;
  /** A class on the wrapping element. */
  className?: string;
}

type DeletionState =
  | { phase: 'confirming' }
  | { phase: 'deleting' }
  | { phase: 'failed' }
  | { phase: 'deleted'; receipt: OrgDeletionReceipt };

/**
 * The default confirmation instruction.
 *
 * @param slug - The org's slug.
 * @returns The instruction text.
 */
function defaultConfirmPrompt(slug: string): ReactNode {
  return `Type ${slug} to confirm.`;
}

/**
 * The default receipt view.
 *
 * @param receipt - The validated receipt.
 * @returns Both timestamps, as the API sent them.
 */
function defaultRenderReceipt(receipt: OrgDeletionReceipt): ReactNode {
  return (
    <dl>
      <dt>Key shredded at</dt>
      <dd>
        <time dateTime={receipt.shreddedAt}>{receipt.shreddedAt}</time>
      </dd>
      <dt>Unrecoverable by</dt>
      <dd>
        <time dateTime={receipt.unrecoverableBy}>
          {receipt.unrecoverableBy}
        </time>
      </dd>
    </dl>
  );
}

/**
 * Deletes an org after the user types its slug, stating
 * {@link ERASURE_COMMITMENT} first and showing the receipt after. Renders
 * nothing unless the user holds `org:delete` in the org. Must sit inside an
 * {@link OrgProvider}, whose client it uses. Unstyled: products place it in
 * their own modal and style it through `className` and the
 * `data-delete-org-dialog` attribute.
 *
 * @param props - See {@link DeleteOrgDialogProps}.
 * @returns The dialog, or nothing without `org:delete`.
 * @throws Error outside an {@link OrgProvider}.
 */
export function DeleteOrgDialog({
  org,
  onDeleted,
  title = 'Delete organization',
  confirmPrompt = defaultConfirmPrompt,
  confirmInputLabel = 'Organization slug',
  deleteLabel = 'Delete organization',
  deletingLabel = 'Deleting…',
  errorMessage = 'The organization could not be deleted.',
  renderReceipt = defaultRenderReceipt,
  className,
}: DeleteOrgDialogProps): ReactElement | null {
  const client = useOrgClient();
  const allowed = usePermission('org:delete', org.orgId);
  const [typed, setTyped] = useState('');
  const [state, setState] = useState<DeletionState>({ phase: 'confirming' });
  const confirmed = typed === org.slug;

  const onChange = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setTyped(event.target.value);
  }, []);

  const onSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!confirmed || state.phase === 'deleting') {
        return;
      }
      setState({ phase: 'deleting' });
      deleteOrg(client, org.orgId).then(
        (receipt) => {
          setState({ phase: 'deleted', receipt });
          onDeleted(receipt);
        },
        () => {
          setState({ phase: 'failed' });
        }
      );
    },
    [client, confirmed, onDeleted, org.orgId, state.phase]
  );

  if (state.phase === 'deleted') {
    return (
      <section
        data-delete-org-dialog=""
        data-phase="deleted"
        className={className}
      >
        <h2>{title}</h2>
        <p>{ERASURE_COMMITMENT}</p>
        {renderReceipt(state.receipt)}
      </section>
    );
  }
  if (!allowed) {
    return null;
  }
  const deleting = state.phase === 'deleting';
  return (
    <section
      data-delete-org-dialog=""
      data-phase={state.phase}
      className={className}
    >
      <h2>{title}</h2>
      <p>{ERASURE_COMMITMENT}</p>
      <form onSubmit={onSubmit}>
        <label>
          {confirmPrompt(org.slug)}
          <input
            aria-label={confirmInputLabel}
            autoComplete="off"
            value={typed}
            onChange={onChange}
            disabled={deleting}
          />
        </label>
        <button type="submit" disabled={!confirmed || deleting}>
          {deleting ? deletingLabel : deleteLabel}
        </button>
      </form>
      {state.phase === 'failed' ? <p role="alert">{errorMessage}</p> : null}
    </section>
  );
}
