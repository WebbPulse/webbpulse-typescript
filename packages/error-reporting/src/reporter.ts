import {
  browserTracingIntegration,
  captureException,
  init,
  type Breadcrumb,
  type BrowserOptions,
  type ErrorEvent,
  type Event,
} from '@sentry/browser';

/** One SDK integration, as the `integrations` option lists them. */
type Integration = Extract<
  NonNullable<BrowserOptions['integrations']>,
  readonly unknown[]
>[number];

/** What the SDK may collect from the page and its requests. */
type DataCollection = NonNullable<BrowserOptions['dataCollection']>;

/** The SDK's own hook for transaction events, under the static lifecycle. */
type TransactionHook = NonNullable<BrowserOptions['beforeSendTransaction']>;

/** A transaction event, as the SDK hands it to `beforeSendTransaction`. */
export type TransactionEvent = Parameters<TransactionHook>[0];

/** A streamed span, as the SDK hands it to `beforeSendSpan`. */
export type StreamedSpan = Parameters<
  NonNullable<BrowserOptions['beforeSendSpan']>
>[0];

/**
 * What a frontend passes to {@link initErrorReporter}. Every value comes from
 * the caller, typically a build-time environment variable read by the app;
 * nothing is baked into the package.
 */
export interface ErrorReporterOptions {
  /**
   * The Spanwake (Sentry compatible) DSN. Missing, empty or blank means
   * reporting is off and the SDK is never initialized.
   */
  readonly dsn?: string | undefined;
  /** The deployment environment, such as `staging` or `production`. */
  readonly environment?: string | undefined;
  /** The release identifier, such as a commit SHA or a dated tag. */
  readonly release?: string | undefined;
  /**
   * Turns on browser tracing at this sample rate, between 0 and 1 inclusive.
   * Tracing stays off when it is not given.
   */
  readonly tracesSampleRate?: number | undefined;
}

/** Extra string tags attached to one reported error. */
export type ErrorTags = Readonly<Record<string, string>>;

/** The handle {@link initErrorReporter} returns. */
export interface ErrorReporter {
  /** Whether the SDK was initialized and errors are sent. */
  readonly enabled: boolean;
  /**
   * Reports an error, or does nothing when reporting is off.
   *
   * @param error - The thrown value to report.
   * @param tags - Optional tags to attach to this error only.
   */
  captureError(error: unknown, tags?: ErrorTags): void;
}

/** The integration name of Sentry session replay, which is never installed. */
const REPLAY_INTEGRATION_NAME = 'Replay';

/**
 * Collects no personal or request data: no user fields, cookies, headers,
 * bodies, query parameters, GraphQL payloads or stack frame variables. This is
 * the SDK 11 replacement for `sendDefaultPii: false`.
 */
const NO_DATA_COLLECTION: DataCollection = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  stackFrameVariables: false,
};

const DISABLED_REPORTER: ErrorReporter = {
  enabled: false,
  captureError: () => undefined,
};

let activeReporter: ErrorReporter = DISABLED_REPORTER;

/**
 * Keys whose value is a URL that may carry a token in its query string or
 * fragment, in breadcrumb data, span data and span attributes.
 */
const URL_KEYS: ReadonlySet<string> = new Set([
  'url',
  'from',
  'to',
  'http.url',
  'url.full',
  'http.target',
]);

/** Keys that hold a URL's query string or fragment on their own. */
const QUERY_KEYS: ReadonlySet<string> = new Set([
  'http.query',
  'http.fragment',
  'url.query',
  'url.fragment',
]);

/** The breadcrumb category of captured console calls, which are never sent. */
const CONSOLE_CATEGORY = 'console';

/**
 * Removes the query string and fragment from a URL, keeping the origin and
 * path that identify the page.
 *
 * @param url - The URL as the SDK recorded it.
 * @returns The URL without its query string or fragment.
 */
function stripQueryAndFragment(url: string): string {
  const cut = url.search(/[?#]/);
  return cut === -1 ? url : url.slice(0, cut);
}

/**
 * Removes every query string and fragment from free text such as a span
 * name, where a URL sits among other words.
 *
 * @param text - The text to scrub.
 * @returns The text with each `?...` or `#...` run removed.
 */
function stripQueriesInText(text: string): string {
  return text.replace(/[?#]\S*/g, '');
}

/**
 * Scrubs one URL-valued entry, which is either a plain string or an attribute
 * object carrying its string under `value`.
 *
 * @param value - The entry as recorded.
 * @returns The entry with its URL stripped, or unchanged when it holds no
 *   string.
 */
function scrubUrlValue(value: unknown): unknown {
  if (typeof value === 'string') {
    return stripQueryAndFragment(value);
  }
  if (
    typeof value === 'object' &&
    value !== null &&
    'value' in value &&
    typeof value.value === 'string'
  ) {
    return { ...value, value: stripQueryAndFragment(value.value) };
  }
  return value;
}

/**
 * Strips the query string and fragment from every URL-valued key of a record,
 * and deletes keys that hold a query string or fragment on their own.
 *
 * @param record - Breadcrumb data, span data or span attributes, scrubbed in
 *   place.
 */
function scrubUrlRecord(record: Record<string, unknown>): void {
  for (const key of Object.keys(record)) {
    if (QUERY_KEYS.has(key)) {
      delete record[key];
    } else if (URL_KEYS.has(key)) {
      record[key] = scrubUrlValue(record[key]);
    }
  }
}

/**
 * Drops console breadcrumbs, whose messages and arguments can carry anything
 * the app logged, and strips URLs in the rest.
 *
 * @param breadcrumb - The breadcrumb the SDK is about to record.
 * @returns The scrubbed breadcrumb, or `null` to drop it.
 */
function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb | null {
  if (breadcrumb.category === CONSOLE_CATEGORY) {
    return null;
  }
  if (breadcrumb.data !== undefined) {
    scrubUrlRecord(breadcrumb.data);
  }
  return breadcrumb;
}

/**
 * Removes what error and transaction events share in personal and request
 * data: the user (and with it the IP address), request bodies, cookies,
 * headers, environment and query string, console breadcrumbs, and query
 * strings and fragments in breadcrumb URLs.
 *
 * @param event - The event, scrubbed in place.
 */
function scrubCommon(event: Event): void {
  delete event.user;
  const url = event.request?.url;
  if (url === undefined) {
    delete event.request;
  } else {
    event.request = { url: stripQueryAndFragment(url) };
  }
  if (event.breadcrumbs !== undefined) {
    event.breadcrumbs = event.breadcrumbs.flatMap((breadcrumb) => {
      const kept = scrubBreadcrumb(breadcrumb);
      return kept === null ? [] : [kept];
    });
  }
}

/**
 * Removes personal and request data from an error event before it leaves the
 * browser: the user (and with it the IP address), request bodies, cookies,
 * headers, environment and query string, and console breadcrumbs. The request
 * URL and breadcrumb URLs survive without their query string or fragment.
 *
 * @param event - The event the SDK is about to send.
 * @returns The same event, scrubbed in place.
 */
export function scrubEvent(event: ErrorEvent): ErrorEvent {
  scrubCommon(event);
  return event;
}

/**
 * Scrubs a transaction event the way {@link scrubEvent} scrubs an error, and
 * also strips URLs from its name, span descriptions and span data. The SDK
 * calls this only under the static trace lifecycle.
 *
 * @param event - The transaction the SDK is about to send.
 * @returns The same transaction, scrubbed in place.
 */
export function scrubTransaction(event: TransactionEvent): TransactionEvent {
  scrubCommon(event);
  if (event.transaction !== undefined) {
    event.transaction = stripQueriesInText(event.transaction);
  }
  for (const span of event.spans ?? []) {
    if (span.description !== undefined) {
      span.description = stripQueriesInText(span.description);
    }
    scrubUrlRecord(span.data);
  }
  return event;
}

/**
 * Strips URLs from a streamed span's name and attributes. This is the hook
 * the SDK's default streaming trace lifecycle calls for every span.
 *
 * @param span - The span the SDK is about to send.
 * @returns The same span, scrubbed in place.
 */
export function scrubSpan(span: StreamedSpan): StreamedSpan {
  span.name = stripQueriesInText(span.name);
  scrubUrlRecord(span.attributes);
  return span;
}

/**
 * Checks a tracing sample rate.
 *
 * @param rate - The rate the caller passed.
 * @returns The rate, unchanged.
 * @throws RangeError when the rate is not a finite number from 0 to 1.
 */
function validSampleRate(rate: number): number {
  if (!Number.isFinite(rate) || rate < 0 || rate > 1) {
    throw new RangeError(
      `tracesSampleRate must be between 0 and 1, received ${String(rate)}`
    );
  }
  return rate;
}

/**
 * Builds the SDK options with the safe defaults: no data collection, every
 * event, breadcrumb, transaction and span scrubbed, no session replay, and
 * tracing only when a sample rate is given.
 *
 * @param dsn - The non-empty DSN.
 * @param options - The caller's options.
 * @returns The options to hand to the SDK.
 */
function browserOptions(
  dsn: string,
  options: ErrorReporterOptions
): BrowserOptions {
  const tracing = options.tracesSampleRate !== undefined;
  const sdkOptions: BrowserOptions = {
    dsn,
    dataCollection: NO_DATA_COLLECTION,
    beforeSend: scrubEvent,
    beforeBreadcrumb: scrubBreadcrumb,
    beforeSendTransaction: scrubTransaction,
    beforeSendSpan: scrubSpan,
    integrations: (defaults: Integration[]): Integration[] => {
      const kept = defaults.filter(
        (integration) => integration.name !== REPLAY_INTEGRATION_NAME
      );
      return tracing ? [...kept, browserTracingIntegration()] : kept;
    },
  };
  if (options.environment !== undefined) {
    sdkOptions.environment = options.environment;
  }
  if (options.release !== undefined) {
    sdkOptions.release = options.release;
  }
  if (options.tracesSampleRate !== undefined) {
    sdkOptions.tracesSampleRate = validSampleRate(options.tracesSampleRate);
  }
  return sdkOptions;
}

/**
 * Turns on browser error reporting when the caller supplies a DSN. Without
 * one, or with an empty one, it initializes nothing and returns a reporter
 * whose {@link ErrorReporter.captureError} does nothing.
 *
 * @param options - The DSN and the optional environment, release and tracing
 *   sample rate.
 * @returns The reporter, which {@link captureError} also uses from then on.
 * @throws RangeError when `tracesSampleRate` is outside 0 to 1.
 */
export function initErrorReporter(
  options: ErrorReporterOptions
): ErrorReporter {
  const dsn = options.dsn?.trim() ?? '';
  if (dsn === '') {
    activeReporter = DISABLED_REPORTER;
    return activeReporter;
  }
  init(browserOptions(dsn, options));
  activeReporter = {
    enabled: true,
    captureError: (error: unknown, tags?: ErrorTags): void => {
      captureException(error, tags === undefined ? undefined : { tags });
    },
  };
  return activeReporter;
}

/**
 * Reports an error through the reporter {@link initErrorReporter} set up. Does
 * nothing until reporting has been turned on with a DSN.
 *
 * @param error - The thrown value to report.
 * @param tags - Optional tags to attach to this error only.
 */
export function captureError(error: unknown, tags?: ErrorTags): void {
  activeReporter.captureError(error, tags);
}
