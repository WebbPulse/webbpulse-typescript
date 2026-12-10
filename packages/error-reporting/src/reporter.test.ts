import type { BrowserOptions, ErrorEvent } from '@sentry/browser';

import type * as ErrorReportingPackage from './index.js';

type Integration = Extract<
  NonNullable<BrowserOptions['integrations']>,
  readonly unknown[]
>[number];

const sentry = vi.hoisted(() => ({
  init: vi.fn<(options: BrowserOptions) => void>(),
  captureException: vi.fn(),
  browserTracingIntegration: vi.fn(() => ({ name: 'BrowserTracing' })),
}));

vi.mock('@sentry/browser', () => sentry);

const DSN = 'https://public@ingest.spanwake.example/1';

/**
 * Imports a fresh copy of the package so each test starts with reporting off.
 *
 * @returns The package's public exports.
 */
async function loadPackage(): Promise<typeof ErrorReportingPackage> {
  vi.resetModules();
  return import('./index.js');
}

/**
 * Reads the options the package handed to the SDK's `init`.
 *
 * @returns The options from the only `init` call.
 */
function initOptions(): BrowserOptions {
  expect(sentry.init).toHaveBeenCalledTimes(1);
  const [options] = sentry.init.mock.calls[0]!;
  return options;
}

/**
 * Resolves the integrations the package would install over a default set.
 *
 * @param options - The options handed to `init`.
 * @param defaults - The SDK's default integrations.
 * @returns The integration names that would be installed.
 */
function installedIntegrations(
  options: BrowserOptions,
  defaults: Integration[]
): string[] {
  const { integrations } = options;
  if (typeof integrations !== 'function') {
    throw new Error('expected an integrations function');
  }
  return integrations(defaults).map((integration) => integration.name);
}

/**
 * Builds an error event carrying every kind of personal and request data.
 *
 * @returns The event.
 */
function eventWithPii(): ErrorEvent {
  return {
    type: undefined,
    message: 'boom',
    user: { id: 'u_1', email: 'a@example.com', ip_address: '203.0.113.7' },
    request: {
      url: 'https://app.example.com/orgs/42?token=secret#frag',
      method: 'POST',
      data: { password: 'hunter2' },
      query_string: 'token=secret',
      cookies: { session: 'abc' },
      headers: { Authorization: 'Bearer secret', Cookie: 'session=abc' },
      env: { REMOTE_ADDR: '203.0.113.7' },
    },
  };
}

beforeEach(() => {
  sentry.init.mockClear();
  sentry.captureException.mockClear();
  sentry.browserTracingIntegration.mockClear();
});

describe('initErrorReporter without a DSN', () => {
  it('does not initialize the SDK on import', async () => {
    await loadPackage();
    expect(sentry.init).not.toHaveBeenCalled();
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['blank', '   '],
  ])('never initializes the SDK when the DSN is %s', async (_label, dsn) => {
    const { initErrorReporter } = await loadPackage();
    const reporter = initErrorReporter({ dsn, environment: 'staging' });
    expect(reporter.enabled).toBe(false);
    expect(sentry.init).not.toHaveBeenCalled();
  });

  it('makes captureError a no-op', async () => {
    const { captureError, initErrorReporter } = await loadPackage();
    const reporter = initErrorReporter({});
    reporter.captureError(new Error('ignored'));
    captureError(new Error('ignored'), { area: 'billing' });
    expect(sentry.captureException).not.toHaveBeenCalled();
  });

  it('makes captureError a no-op before init is called', async () => {
    const { captureError } = await loadPackage();
    captureError(new Error('ignored'));
    expect(sentry.captureException).not.toHaveBeenCalled();
  });
});

describe('initErrorReporter with a DSN', () => {
  it('initializes the SDK with safe defaults', async () => {
    const { initErrorReporter } = await loadPackage();
    const reporter = initErrorReporter({
      dsn: DSN,
      environment: 'production',
      release: '2026-12-09-abc123',
    });
    expect(reporter.enabled).toBe(true);
    const options = initOptions();
    expect(options).toMatchObject({
      dsn: DSN,
      dataCollection: {
        userInfo: false,
        cookies: false,
        httpHeaders: false,
        httpBodies: [],
        urlQueryParams: false,
        graphQL: { document: false, variables: false },
        stackFrameVariables: false,
      },
      environment: 'production',
      release: '2026-12-09-abc123',
    });
    expect(options.tracesSampleRate).toBeUndefined();
    expect(options.beforeSend).toBeTypeOf('function');
  });

  it('never installs session replay and leaves tracing off by default', async () => {
    const { initErrorReporter } = await loadPackage();
    initErrorReporter({ dsn: DSN });
    const names = installedIntegrations(initOptions(), [
      { name: 'Breadcrumbs' },
      { name: 'Replay' },
    ]);
    expect(names).toEqual(['Breadcrumbs']);
    expect(sentry.browserTracingIntegration).not.toHaveBeenCalled();
  });

  it('turns tracing on only with an explicit sample rate', async () => {
    const { initErrorReporter } = await loadPackage();
    initErrorReporter({ dsn: DSN, tracesSampleRate: 0.1 });
    const options = initOptions();
    expect(options.tracesSampleRate).toBe(0.1);
    expect(installedIntegrations(options, [{ name: 'Breadcrumbs' }])).toEqual([
      'Breadcrumbs',
      'BrowserTracing',
    ]);
  });

  it.each([-0.1, 1.5, Number.NaN])(
    'rejects a sample rate of %s',
    async (rate) => {
      const { initErrorReporter } = await loadPackage();
      expect(() =>
        initErrorReporter({ dsn: DSN, tracesSampleRate: rate })
      ).toThrow(RangeError);
      expect(sentry.init).not.toHaveBeenCalled();
    }
  );

  it('reports errors through the reporter and the module helper', async () => {
    const { captureError, initErrorReporter } = await loadPackage();
    const reporter = initErrorReporter({ dsn: DSN });
    const first = new Error('first');
    const second = new Error('second');
    reporter.captureError(first);
    captureError(second, { area: 'billing' });
    expect(sentry.captureException).toHaveBeenNthCalledWith(
      1,
      first,
      undefined
    );
    expect(sentry.captureException).toHaveBeenNthCalledWith(2, second, {
      tags: { area: 'billing' },
    });
  });
});

describe('beforeSend scrubbing', () => {
  it('strips the user, IP, cookies, headers and request data', async () => {
    const { initErrorReporter } = await loadPackage();
    initErrorReporter({ dsn: DSN });
    const { beforeSend } = initOptions();
    if (beforeSend === undefined) {
      throw new Error('expected beforeSend');
    }
    const sent = await beforeSend(eventWithPii(), {});
    expect(sent).not.toBeNull();
    expect(sent?.user).toBeUndefined();
    expect(sent?.request).toEqual({
      url: 'https://app.example.com/orgs/42',
    });
    expect(sent?.message).toBe('boom');
  });

  it('drops a request that has no URL', async () => {
    const { scrubEvent } = await loadPackage();
    const event: ErrorEvent = {
      type: undefined,
      request: { headers: { Cookie: 'session=abc' } },
    };
    expect(scrubEvent(event).request).toBeUndefined();
  });
});
