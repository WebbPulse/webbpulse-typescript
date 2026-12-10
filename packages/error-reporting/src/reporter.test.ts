import type { BrowserOptions, ErrorEvent } from '@sentry/browser';

import type * as ErrorReportingPackage from './index.js';
import type { StreamedSpan, TransactionEvent } from './index.js';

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
 * Turns reporting on and reads the options the package handed to `init`.
 *
 * @returns The options from the only `init` call.
 */
async function enabledOptions(): Promise<BrowserOptions> {
  const { initErrorReporter } = await loadPackage();
  initErrorReporter({ dsn: DSN, tracesSampleRate: 1 });
  return initOptions();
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

describe('beforeBreadcrumb scrubbing', () => {
  it('strips the query string and fragment from fetch breadcrumb URLs', async () => {
    const { beforeBreadcrumb } = await enabledOptions();
    if (beforeBreadcrumb === undefined) {
      throw new Error('expected beforeBreadcrumb');
    }
    const kept = beforeBreadcrumb({
      category: 'fetch',
      data: {
        method: 'GET',
        url: 'https://api.example.com/verify?token=secret#code=abc',
        'http.query': '?token=secret',
        'http.fragment': '#code=abc',
        status_code: 200,
      },
    });
    expect(kept?.data).toEqual({
      method: 'GET',
      url: 'https://api.example.com/verify',
      status_code: 200,
    });
  });

  it('strips navigation from and to URLs', async () => {
    const { beforeBreadcrumb } = await enabledOptions();
    if (beforeBreadcrumb === undefined) {
      throw new Error('expected beforeBreadcrumb');
    }
    const kept = beforeBreadcrumb({
      category: 'navigation',
      data: { from: '/login?magic=secret', to: '/handoff#code=abc' },
    });
    expect(kept?.data).toEqual({ from: '/login', to: '/handoff' });
  });

  it('drops console breadcrumbs', async () => {
    const { beforeBreadcrumb } = await enabledOptions();
    if (beforeBreadcrumb === undefined) {
      throw new Error('expected beforeBreadcrumb');
    }
    const kept = beforeBreadcrumb({
      category: 'console',
      level: 'log',
      message: 'user a@example.com signed in',
      data: { arguments: ['user a@example.com signed in'] },
    });
    expect(kept).toBeNull();
  });
});

describe('scrubEvent breadcrumbs', () => {
  it('strips breadcrumb URLs and drops console breadcrumbs already on the event', async () => {
    const { scrubEvent } = await loadPackage();
    const event: ErrorEvent = {
      type: undefined,
      breadcrumbs: [
        {
          category: 'xhr',
          data: { url: 'https://api.example.com/a?token=secret#code=abc' },
        },
        { category: 'console', message: 'secret' },
        { category: 'navigation', data: { from: '/x?y=1', to: '/z#w' } },
      ],
    };
    expect(scrubEvent(event).breadcrumbs).toEqual([
      { category: 'xhr', data: { url: 'https://api.example.com/a' } },
      { category: 'navigation', data: { from: '/x', to: '/z' } },
    ]);
  });
});

describe('beforeSendTransaction scrubbing', () => {
  it('strips URLs from the request, name, span descriptions and span data', async () => {
    const { beforeSendTransaction } = await enabledOptions();
    if (beforeSendTransaction === undefined) {
      throw new Error('expected beforeSendTransaction');
    }
    const transaction: TransactionEvent = {
      type: 'transaction',
      transaction: '/verify?token=secret',
      user: { ip_address: '203.0.113.7' },
      request: {
        url: 'https://app.example.com/verify?token=secret#code=abc',
        headers: { Cookie: 'session=abc' },
      },
      spans: [
        {
          span_id: 's1',
          trace_id: 't1',
          start_timestamp: 1,
          status: 'ok',
          description: 'GET https://api.example.com/me?token=secret',
          data: {
            'http.url': 'https://api.example.com/me?token=secret',
            'url.full': 'https://api.example.com/me#code=abc',
            'http.query': '?token=secret',
            'sentry.op': 'http.client',
          },
        },
      ],
    };
    const sent = await beforeSendTransaction(transaction, {});
    expect(sent?.user).toBeUndefined();
    expect(sent?.request).toEqual({ url: 'https://app.example.com/verify' });
    expect(sent?.transaction).toBe('/verify');
    expect(sent?.spans?.[0]?.description).toBe(
      'GET https://api.example.com/me'
    );
    expect(sent?.spans?.[0]?.data).toEqual({
      'http.url': 'https://api.example.com/me',
      'url.full': 'https://api.example.com/me',
      'sentry.op': 'http.client',
    });
  });
});

describe('beforeSendSpan scrubbing', () => {
  it('strips URLs from streamed span names and attributes', async () => {
    const { beforeSendSpan } = await enabledOptions();
    if (beforeSendSpan === undefined) {
      throw new Error('expected beforeSendSpan');
    }
    const span: StreamedSpan = {
      trace_id: 't1',
      span_id: 's1',
      name: 'GET https://api.example.com/me?token=secret',
      start_timestamp: 1,
      status: 'ok',
      is_segment: false,
      attributes: {
        url: 'https://api.example.com/me?token=secret#code=abc',
        'url.full': {
          type: 'string',
          value: 'https://api.example.com/me?token=secret',
        },
        'url.query': 'token=secret',
        'url.fragment': 'code=abc',
        'http.request.method': 'GET',
      },
    };
    const sent = beforeSendSpan(span);
    expect(sent.name).toBe('GET https://api.example.com/me');
    expect(sent.attributes).toEqual({
      url: 'https://api.example.com/me',
      'url.full': { type: 'string', value: 'https://api.example.com/me' },
      'http.request.method': 'GET',
    });
  });
});
