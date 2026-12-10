import {
  browserTracingIntegration,
  captureException,
  init,
  type BrowserOptions,
  type ErrorEvent,
} from '@sentry/browser';

/** One SDK integration, as the `integrations` option lists them. */
type Integration = Extract<
  NonNullable<BrowserOptions['integrations']>,
  readonly unknown[]
>[number];

/** What the SDK may collect from the page and its requests. */
type DataCollection = NonNullable<BrowserOptions['dataCollection']>;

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
 * Removes personal and request data from an error event before it leaves the
 * browser: the user (and with it the IP address), request bodies, cookies,
 * headers, environment and query string. Only the request URL survives, and
 * without its query string or fragment.
 *
 * @param event - The event the SDK is about to send.
 * @returns The same event, scrubbed in place.
 */
export function scrubEvent(event: ErrorEvent): ErrorEvent {
  delete event.user;
  const url = event.request?.url;
  if (url === undefined) {
    delete event.request;
  } else {
    event.request = { url: stripQueryAndFragment(url) };
  }
  return event;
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
 * Builds the SDK options with the safe defaults: no data collection, every event
 * scrubbed, no session replay, and tracing only when a sample rate is given.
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
