import { http, HttpResponse } from 'msw';
import { setupWorker, type SetupWorker } from 'msw/browser';

/**
 * The fake Ghost Admin API: an MSW worker with layered handlers. Per-test
 * registrations (resource fakes, boot overrides, fakeEndpoint) win over the
 * persistent boot table; anything else the worker owns (admin API paths,
 * blocklisted external origins) is recorded and served a 418 that fails the
 * test in afterEach. Everything else (vite modules, assets) bypasses.
 */

const ADMIN_API_PATTERN = /\/ghost\/api\/admin\//;
const ADMIN_API_PREFIX = /^.*\/ghost\/api\/admin/;

/** The request's path + query, relative to the admin API root (e.g. "/tags/?limit=100"). */
function toAdminApiPath(url: string): string {
  return url.replace(ADMIN_API_PREFIX, '');
}

/** The fake Tinybird API origin the tinybird helpers serve into `config.stats` (see tinybird.ts). */
export const TINYBIRD_ORIGIN = 'https://tinybird.test';

/**
 * External origins the app calls at runtime: 418 unless declared with
 * `fakeEndpoint`. `isMatch` mirrors `pattern` for the in-flight ledger.
 */
const EXTERNAL_URL_BLOCKLIST: Array<{ pattern: string; isMatch: (url: string) => boolean }> = [
  // ghost.org, incl. the what's-new changelog feed (src/whats-new/hooks/use-changelog.ts)
  { pattern: 'https://ghost.org/*', isMatch: (url) => url.startsWith('https://ghost.org/') },
  // ActivityPub API root (admin-x-framework utils/helpers.ts)
  { pattern: '*/.ghost/activitypub/*', isMatch: (url) => url.includes('/.ghost/activitypub/') },
  // Unsplash API (kg-unsplash-selector UnsplashProvider)
  {
    pattern: 'https://api.unsplash.com/*',
    isMatch: (url) => url.startsWith('https://api.unsplash.com/'),
  },
  // Tinybird pipes (analytics); declare per test with fakeTinybirdPipe (tinybird.ts)
  { pattern: `${TINYBIRD_ORIGIN}/*`, isMatch: (url) => url.startsWith(`${TINYBIRD_ORIGIN}/`) },
  // Private-site login on any site origin (src/hooks/use-private-site-login.ts)
  { pattern: '*/private/', isMatch: (url) => new URL(url).pathname.endsWith('/private/') },
  // Sentry ingest (src/sentry), reached only when a spec serves a DSN on /site/
  {
    pattern: 'https://*.sentry.io/*',
    isMatch: (url) => new URL(url).hostname.endsWith('.sentry.io'),
  },
];

// Per-test preview URLs are arbitrary site origins, so they cannot live in
// the static external blocklist. Track the declared ones for teardown just
// like admin API and blocklisted requests.
const trackedSitePreviewUrls = new Set<string>();

function previewUrlKey(url: string): string {
  const parsed = new URL(url);
  return `${parsed.origin}${parsed.pathname}`;
}

function isTrackedUrl(url: string): boolean {
  return (
    ADMIN_API_PATTERN.test(url) ||
    EXTERNAL_URL_BLOCKLIST.some(({ isMatch }) => isMatch(url)) ||
    trackedSitePreviewUrls.has(previewUrlKey(url))
  );
}

/** External boot chrome, served by default like the boot table; override per test with `fakeEndpoint`. */
const DEFAULT_EXTERNAL_RESPONSES: Array<{ method: string; url: string; response: unknown }> = [
  { method: 'GET', url: 'https://ghost.org/changelog.json', response: { posts: [] } },
];

// Routes listed by the 418 responses: boot entries first, per-test
// registrations appended and trimmed back on reset.
const registeredRoutes: string[] = [];
let bootRouteCount = 0;

export function registerRoute(method: string, path: string | RegExp): void {
  registeredRoutes.push(`${method} ${path}`);
}

let recorded418s: string[] = [];
let unhandledRequestsAllowed = false;

// Snapshot taken by resetFakeApi: the verification runs after the reset has
// trimmed the live route listing.
let routesDuringLastTest: string[] = [];

/** Record a 418-serving request so `verifyNoUnhandledRequests` can fail the test. */
export function record418(description: string): void {
  recorded418s.push(description);
}

/** Per-test opt-out from the fail-on-unhandled-request check; resets after each test. */
export function allowUnhandledRequests(): void {
  unhandledRequestsAllowed = true;
}

/** Throws if any request was served a 418 during the test (unless opted out), then resets the bookkeeping. */
export function verifyNoUnhandledRequests(): void {
  const requests = recorded418s;
  const allowed = unhandledRequestsAllowed;
  recorded418s = [];
  unhandledRequestsAllowed = false;

  if (!allowed && requests.length > 0) {
    const faked = routesDuringLastTest.length > 0 ? routesDuringLastTest : registeredRoutes;

    throw new Error(
      [
        'Request(s) no fake handled (served a 418) during this test:',
        ...requests.map((request) => `  - ${request}`),
        '',
        'Declare admin API requests with a resource fake (fakeTags, fakeMembers, ...) or a renderAdminApp boot override,',
        'external requests with fakeEndpoint(method, url, response),',
        'or call allowUnhandledRequests() at the start of the test to opt out.',
        '',
        'Faked during this test:',
        ...faked.map((route) => `  - ${route}`),
      ].join('\n'),
    );
  }
}

// In-flight ledger (key → "METHOD path") for requests the worker owns;
// drained in afterEach so stragglers can't cross test boundaries. MSW only
// hears of a request once the service worker has relayed it, so the page also
// records each request from the moment it issues one (trackIssuedRequests) —
// otherwise a request still inside the service worker slips past the drain
// and lands in the next test.
const inFlightRequests = new Map<string, string>();

function describeRequest(method: string, url: string): string {
  const path = ADMIN_API_PATTERN.test(url) ? toAdminApiPath(url) : url;
  return `${method.toUpperCase()} ${path}`;
}

let issuedRequestCount = 0;

/** Records a request the page issues, until the returned callback settles it. */
function recordIssuedRequest(method: string, url: string): () => void {
  if (!isTrackedUrl(url)) {
    return () => {};
  }
  issuedRequestCount += 1;
  const key = `issued:${issuedRequestCount}`;
  inFlightRequests.set(key, describeRequest(method, url));
  return () => {
    inFlightRequests.delete(key);
  };
}

function absoluteUrl(url: string | URL): string | undefined {
  try {
    return new URL(url, document.baseURI).href;
  } catch {
    return undefined;
  }
}

let issuedRequestsTracked = false;

/**
 * Wraps fetch and XHR (the framework's upload path, for progress) so the
 * ledger sees each request from the call. Install before any spec module
 * loads, so nothing holds the unwrapped fetch.
 */
export function trackIssuedRequests(): void {
  if (issuedRequestsTracked) {
    return;
  }
  issuedRequestsTracked = true;

  const originalFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : absoluteUrl(input);
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
    const settle = url ? recordIssuedRequest(method, url) : () => {};
    try {
      return originalFetch(input, init).finally(settle);
    } catch (error) {
      settle();
      throw error;
    }
  };

  // Unbound on purpose: each is re-applied to the request instance it wraps.
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const { open, send } = XMLHttpRequest.prototype;
  const opened = new WeakMap<XMLHttpRequest, { method: string; url: string | undefined }>();
  XMLHttpRequest.prototype.open = function (
    this: XMLHttpRequest,
    method: string,
    url: string | URL,
    ...rest: unknown[]
  ) {
    opened.set(this, { method, url: absoluteUrl(url) });
    Reflect.apply(open, this, [method, url, ...rest]);
  };
  XMLHttpRequest.prototype.send = function (
    this: XMLHttpRequest,
    body?: Document | XMLHttpRequestBodyInit | null,
  ) {
    const request = opened.get(this);
    const settle = request?.url ? recordIssuedRequest(request.method, request.url) : () => {};
    this.addEventListener('loadend', settle, { once: true });
    try {
      send.call(this, body);
    } catch (error) {
      settle();
      throw error;
    }
  };
}

function trackInFlightRequests(worker: SetupWorker): void {
  worker.events.on('request:start', ({ request, requestId }) => {
    if (isTrackedUrl(request.url)) {
      inFlightRequests.set(requestId, describeRequest(request.method, request.url));
    }
  });
  // msw 2.x emits "request:end" for completed requests but only
  // "unhandledException" when a handler throws — listen to both, or a
  // throwing fake leaks its ledger entry.
  worker.events.on('request:end', ({ requestId }) => {
    inFlightRequests.delete(requestId);
  });
  worker.events.on('unhandledException', ({ requestId }) => {
    inFlightRequests.delete(requestId);
  });
}

export interface SettleRequestsOptions {
  /** How long the ledger must stay continuously empty before resolving. */
  quietMs?: number;
  /** Deadline; throws listing the still-pending requests when exceeded. */
  timeoutMs?: number;
}

const SETTLE_POLL_MS = 10;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Resolves once no tracked request has been in flight for `quietMs` continuously.
 * Teardown drains with it. A spec waits on it for every section on screen to have
 * its data, before a gesture that the page reflowing mid-way would knock off target,
 * such as a drag.
 */
export async function settleRequests({
  quietMs = 50,
  timeoutMs = 2000,
}: SettleRequestsOptions = {}): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let quietSince: number | undefined;

  while (Date.now() < deadline) {
    if (inFlightRequests.size === 0) {
      quietSince ??= Date.now();
      if (Date.now() - quietSince >= quietMs) {
        return;
      }
    } else {
      quietSince = undefined;
    }
    await sleep(SETTLE_POLL_MS);
  }

  if (inFlightRequests.size === 0) {
    return;
  }

  throw new Error(
    [
      `Request(s) still in flight after ${timeoutMs}ms:`,
      // The page and MSW can both hold the same request.
      ...[...new Set(inFlightRequests.values())].map((description) => `  - ${description}`),
    ].join('\n'),
  );
}

let worker: SetupWorker | undefined;

function runningWorker(): SetupWorker {
  if (!worker) {
    throw new Error(
      'MSW worker is not running — acceptance tests must be run through vitest.acceptance.config.ts (its setup file starts the worker)',
    );
  }
  return worker;
}

type AdminApiResolver = (
  request: Request,
  apiPath: string,
) => Promise<Response | undefined> | Response | undefined;

/**
 * Register a runtime admin-API handler; a resolver returning `undefined`
 * falls through to the boot table, then the 418 catch-all.
 */
export function registerAdminApiHandler(resolver: AdminApiResolver): void {
  runningWorker().use(
    http.all(ADMIN_API_PATTERN, async ({ request }) => {
      return await resolver(request, toAdminApiPath(request.url));
    }),
  );
}

export interface FakeEndpointOptions {
  status?: number;
  /** Override the response Content-Type; binary endpoint fakes require this. */
  contentType?: string;
}

/**
 * Fake one non-admin-API absolute URL for the current test (wins over the
 * external-origin blocklist, resets between tests). Admin API paths belong
 * to resource fakes / boot overrides / `fakeAdminEndpoint`. Returns a
 * capture of every matched request for payload assertions.
 */
/**
 * A request body as something a test can assert against.
 *
 * JSON where the request is JSON. Multipart bodies are read as an object too, keyed by field
 * name, with files reduced to their name and type — otherwise a file upload's body is invisible
 * to tests and the only assertable thing about it is that it happened. Repeated fields (labels,
 * `mapping[column]`) collect into arrays. A plain-text body that is not JSON (e.g. Sentry's
 * NDJSON envelopes) is its text. Anything else stays undefined, including a request with no
 * body at all.
 */
async function parseRequestBody(request: Request): Promise<unknown> {
  const contentType = request.headers.get('content-type') ?? '';

  if (
    !contentType.includes('multipart/form-data') &&
    !contentType.includes('application/x-www-form-urlencoded')
  ) {
    try {
      return await request.clone().json();
    } catch {
      if (!contentType.startsWith('text/plain')) {
        return undefined;
      }
      return (await request.clone().text()) || undefined;
    }
  }

  try {
    const form = await request.clone().formData();
    // Collected as a Map so a field named after a prototype method cannot read as one
    // already seen, then collapsed: a field that appeared once is worth asserting against
    // as its own value rather than as a one-element array.
    const fields = new Map<string, unknown[]>();
    form.forEach((value, key) => {
      const parsed = value instanceof File ? { filename: value.name, type: value.type } : value;
      fields.set(key, [...(fields.get(key) ?? []), parsed]);
    });
    return Object.fromEntries(
      [...fields].map(([key, values]) => [key, values.length === 1 ? values[0] : values]),
    );
  } catch {
    return undefined;
  }
}

export function fakeEndpoint(
  method: string,
  url: string,
  response: unknown,
  { status = 200 }: FakeEndpointOptions = {},
): EndpointCapture {
  const expectedMethod = method.toUpperCase();
  const requests: CapturedEndpointRequest[] = [];

  runningWorker().use(
    http.all(url, async ({ request }) => {
      if (request.method !== expectedMethod) {
        return undefined;
      }

      requests.push({
        url: request.url,
        body: await parseRequestBody(request),
        headers: Object.fromEntries(request.headers),
      });

      return HttpResponse.json(response as Record<string, unknown>, { status });
    }),
  );

  return {
    requests,
    get lastRequest() {
      return requests[requests.length - 1];
    },
  };
}

// A 1×1 transparent GIF.
const PIXEL_GIF = Uint8Array.from(
  atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'),
  (char) => char.charCodeAt(0),
);

/**
 * Serves a one-pixel image at an absolute URL for the current test, readable
 * across origins, so a card that measures its image (the header card's
 * average colour) loads it instead of failing.
 */
export function fakeImage(url: string): void {
  runningWorker().use(
    http.get(url, () =>
      HttpResponse.arrayBuffer(PIXEL_GIF.buffer, {
        headers: { 'Content-Type': 'image/gif', 'Access-Control-Allow-Origin': '*' },
      }),
    ),
  );
}

export interface CapturedEndpointRequest {
  url: string;
  /** Parsed JSON, multipart fields, or plain text; undefined when there is no body. */
  body: unknown;
  /** The headers as the request was sent, with lowercase names. */
  headers: Record<string, string>;
}

export interface EndpointCapture {
  /** Every matched request, oldest first. */
  requests: CapturedEndpointRequest[];
  readonly lastRequest: CapturedEndpointRequest | undefined;
}

export interface SitePreviewRequest {
  /** The requested preview URL, including the admin_toolbar query parameter. */
  url: string;
  /** The raw x-ghost-preview header; parse with URLSearchParams. */
  preview: string;
  accept: string | null;
}

export interface SitePreviewCapture {
  /** Every preview request, oldest first. */
  requests: SitePreviewRequest[];
}

/**
 * Serves the HTML fetched by the design/announcement preview and captures
 * the x-ghost-preview contract. The app writes this HTML into buffered
 * iframes; specs should assert the captured preview parameters rather than
 * reaching through the implementation-detail iframe.
 */
export function fakeSitePreview(url: string, html: string): SitePreviewCapture {
  const requests: SitePreviewRequest[] = [];

  trackedSitePreviewUrls.add(previewUrlKey(url));
  registerRoute('POST', `${url}?admin_toolbar=0`);
  runningWorker().use(
    http.post(url, ({ request }) => {
      requests.push({
        url: request.url,
        preview: request.headers.get('x-ghost-preview') ?? '',
        accept: request.headers.get('accept'),
      });

      return HttpResponse.text(html, {
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }),
  );

  return { requests };
}

// A named non-`unknown` union: `unknown | fn` collapses to `unknown` and the
// function form's parameter would lose contextual typing.
type FakeAdminEndpointResponseBody = object | unknown[] | ArrayBuffer | null;
export type FakeAdminEndpointResponse =
  | FakeAdminEndpointResponseBody
  | ((request: CapturedEndpointRequest) => unknown);

/**
 * Fake one admin API endpoint that has no resource fake. `apiPath` is
 * relative to /ghost/api/admin (string = exact including the query, RegExp =
 * test). `response` may be a synchronous or async function of the captured request —
 * `({body}) => body` echoes. A `Response`, given or returned, is served as it is, so a
 * function can answer with a status that depends on the request. Returns a capture of
 * every matched request. Prefer `defineResource` for browse endpoints.
 */
export function fakeAdminEndpoint(
  method: string,
  apiPath: string | RegExp,
  response: FakeAdminEndpointResponse,
  { status = 200, contentType }: FakeEndpointOptions = {},
): EndpointCapture {
  const expectedMethod = method.toUpperCase();
  const requests: CapturedEndpointRequest[] = [];

  registerRoute(expectedMethod, apiPath);
  registerAdminApiHandler(async (request, path) => {
    const isMatch = typeof apiPath === 'string' ? path === apiPath : apiPath.test(path);
    if (request.method !== expectedMethod || !isMatch) {
      return undefined;
    }

    const captured: CapturedEndpointRequest = {
      url: request.url,
      body: await parseRequestBody(request),
      headers: Object.fromEntries(request.headers),
    };
    requests.push(captured);

    const responseBody: unknown =
      typeof response === 'function' ? await response(captured) : response;

    if (responseBody instanceof Response) {
      // A body can be read only once, so every request is served its own copy.
      return responseBody.clone();
    }

    if (responseBody instanceof ArrayBuffer) {
      return new HttpResponse(responseBody, {
        status,
        headers: contentType ? { 'Content-Type': contentType } : undefined,
      });
    }

    return HttpResponse.json(responseBody as Record<string, unknown>, { status });
  });

  return {
    requests,
    get lastRequest() {
      return requests[requests.length - 1];
    },
  };
}

export interface StartFakeApiOptions {
  /** The persistent lowest-priority resolver for the shell boot table. */
  resolver: AdminApiResolver;
  /** "METHOD path" descriptions of the boot table, for the 418 route listing. */
  routes: string[];
}

export async function startFakeApi({
  resolver,
  routes,
}: StartFakeApiOptions): Promise<SetupWorker> {
  if (worker) {
    return worker;
  }

  registeredRoutes.push(
    ...routes,
    ...DEFAULT_EXTERNAL_RESPONSES.map(({ method, url }) => `${method} ${url}`),
  );
  bootRouteCount = registeredRoutes.length;

  // Initial handlers persist across resetHandlers(); order is priority.
  worker = setupWorker(
    // Shell boot table.
    http.all(ADMIN_API_PATTERN, async ({ request }) => {
      return await resolver(request, toAdminApiPath(request.url));
    }),
    // 418 catch-all for the rest of the admin API.
    http.all(ADMIN_API_PATTERN, ({ request }) => {
      const apiPath = toAdminApiPath(request.url);
      record418(`${request.method} ${apiPath}`);
      return new HttpResponse(
        [
          'No fake handles this request. If it is needed for the test, declare it with a resource fake (fakeTags, fakeMembers, ...) or a renderAdminApp boot override',
          '',
          `Request: ${request.method} ${apiPath}`,
          '',
          'Currently faked:',
          ...registeredRoutes,
        ].join('\n'),
        { status: 418 },
      );
    }),
    // External boot chrome defaults.
    ...DEFAULT_EXTERNAL_RESPONSES.map(({ method, url, response }) =>
      http.all(url, ({ request }) => {
        if (request.method !== method) {
          return undefined;
        }
        return HttpResponse.json(response as Record<string, unknown>);
      }),
    ),
    // 418 catch-alls for the blocklisted external origins.
    ...EXTERNAL_URL_BLOCKLIST.map(({ pattern }) =>
      http.all(pattern, ({ request }) => {
        record418(`${request.method} ${request.url} (external origin)`);
        return new HttpResponse(
          `No fake handles this external request. Declare it with fakeEndpoint("${request.method}", "${request.url}", ...)`,
          { status: 418 },
        );
      }),
    ),
  );

  trackInFlightRequests(worker);

  // MSW stops its service worker on `beforeunload`. Nothing here ever unloads
  // the page — vitest disposes it — so that listener buys this tier nothing,
  // and it actively hurts: a spec reads the app's unsaved-changes guard by
  // dispatching a synthetic `beforeunload` (see unsavedChangesGuarded), which
  // would take the fake API down with it. Drop it as the worker registers it,
  // then put back exactly what was there — the browser runner installs its own
  // addEventListener, and discarding it silently breaks error reporting.
  const installed = Object.getOwnPropertyDescriptor(window, 'addEventListener');
  const addListener = window.addEventListener.bind(window);
  window.addEventListener = function (type: string, ...rest: unknown[]) {
    if (type === 'beforeunload') {
      return;
    }
    (addListener as (...args: unknown[]) => void)(type, ...rest);
  } as typeof window.addEventListener;

  try {
    await worker.start({
      serviceWorker: { url: '/mockServiceWorker.js' },
      onUnhandledRequest: 'bypass',
      quiet: true,
    });
  } finally {
    if (installed) {
      Object.defineProperty(window, 'addEventListener', installed);
    } else {
      Reflect.deleteProperty(window, 'addEventListener');
    }
  }

  return worker;
}

export function resetFakeApi(): void {
  routesDuringLastTest = [...registeredRoutes];
  worker?.resetHandlers();
  registeredRoutes.length = bootRouteCount;
  trackedSitePreviewUrls.clear();
}
