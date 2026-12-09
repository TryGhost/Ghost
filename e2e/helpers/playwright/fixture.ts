import baseDebug from '@tryghost/debug';
import { AnalyticsOverviewPage } from '@/helpers/pages';
import { AssignableStaffRoleName, StaffAccount, createStaffAccountFactory } from '@/data-factory';
import {
  Browser,
  BrowserContext,
  Page,
  Request,
  Response,
  TestInfo,
  test as base,
} from '@playwright/test';
import {
  EGRESS_ENFORCE,
  EGRESS_MOCK_RESPONSE_HEADER,
  EGRESS_MONITOR_ENABLED,
} from '@/helpers/environment/constants';
import { EmailClient, MailPit } from '@/helpers/services/email/mail-pit';
import { FakeMailgunServer, MailgunTestService } from '@/helpers/services/mailgun';
import { FakeStripeServer, StripeTestService, WebhookClient } from '@/helpers/services/stripe';
import { FakeUpdateCheckServer, type UpdateCheckNotice } from '@/helpers/services/update-check';
import { FakeUpgradeHost } from '@/helpers/services/upgrade';
import { FixtureApp } from '@/helpers/services/apps';
import { GHOST_OWNER } from '@/helpers/environment/constants';
import { GhostInstance, getEnvironmentManager, isAllowedBrowserUrl } from '@/helpers/environment';
import { SettingsService } from '@/helpers/services/settings/settings-service';
import { extractInviteLink } from '@/helpers/services/email/utils';
import { revealHiddenEditorChromeIn } from './editor-writing-focus';

const debug = baseDebug('e2e:ghost-fixture');
const STRIPE_SECRET_KEY = 'sk_test_e2eTestKey';
const STRIPE_PUBLISHABLE_KEY = 'pk_test_e2eTestKey';

type ResolvedIsolation = 'per-file' | 'per-test';
type LabsFlags = Record<string, boolean>;

/**
 * The subset of fixture options that defines whether a per-file environment can
 * be reused for the next test in the same file.
 *
 * Any new fixture option that changes persistent Ghost state or boot-time config
 * must make an explicit choice:
 * - include it here so it participates in environment reuse, or
 * - force per-test isolation instead of participating in per-file reuse.
 */
interface EnvironmentIdentity {
  config?: GhostConfig;
  labs?: LabsFlags;
}

interface PerFileInstanceCache {
  suiteKey: string;
  environmentSignature: string;
  instance: GhostInstance;
}

interface PerFileAuthenticatedSessionCache {
  ghostAccountOwner: User;
  storageState: Awaited<ReturnType<BrowserContext['storageState']>>;
}

interface TestEnvironmentContext {
  holder: GhostInstance;
  resolvedIsolation: ResolvedIsolation;
  cycle: () => Promise<void>;
  getResetEnvironmentBlocker: () => string | null;
  markResetEnvironmentBlocker: (fixtureName: string) => void;
}

interface InternalFixtures {
  _testEnvironmentContext: TestEnvironmentContext;
}

interface WorkerFixtures {
  _egressSummary: void;
}

let cachedPerFileInstance: PerFileInstanceCache | null = null;
let cachedPerFileAuthenticatedSession: PerFileAuthenticatedSessionCache | null = null;

// External hosts requested by the browser, accumulated across a worker so the
// worker teardown can print them (the server-side equivalent comes from the DNS
// sidecar). Worker-scoped, like the caches above. Each host keeps the first few
// requests (URL and test) so a CI failure names its source.
const workerBrowserEgressHosts = new Map<string, Set<string>>();
const EGRESS_REQUESTS_PER_HOST = 5;

export interface User {
  name: string;
  email: string;
  password: string;
}

export interface GhostConfig {
  // Any hostSettings path, spelled the way the environment does: double underscores for
  // nesting, so `hostSettings__limits__staff__max`. Open rather than enumerated, because a
  // limit is just configuration and a test wanting a new one should not also need a new
  // field here.
  [key: `hostSettings__${string}`]: string | undefined;
  // A labs flag that has to be on when Ghost boots, as the `apps` flag does for its OAuth
  // provider. `labs` sets flags after boot.
  [key: `labs__${string}`]: string | undefined;
}

export interface GhostInstanceFixture {
  ghostInstance: GhostInstance;
  // Opt a file into per-test isolation without relying on Playwright-wide fullyParallel.
  isolation?: 'per-test';
  resolvedIsolation: ResolvedIsolation;
  // Hook-only escape hatch for per-file mode before stateful fixtures are resolved.
  resetEnvironment: () => Promise<void>;
  // Participates in per-file environment identity.
  labs?: LabsFlags;
  // Participates in per-file environment identity.
  config?: GhostConfig;
  // Forces per-test isolation because Ghost boots against a per-test fake Stripe server.
  stripeEnabled?: boolean;
  stripeServer?: FakeStripeServer;
  stripe?: StripeTestService;
  mailgunEnabled?: boolean;
  mailgunServer?: FakeMailgunServer;
  mailgun?: MailgunTestService;
  // Forces per-test isolation because Ghost boots against a per-test fake upgrade host.
  upgradeHostEnabled?: boolean;
  upgradeHost?: FakeUpgradeHost;
  // Forces per-test isolation because Ghost checks for updates against a per-test fake as it boots.
  updateCheckEnabled?: boolean;
  // What the fake serves. Ghost checks once as it boots, so they are set before it starts.
  updateCheckNotifications: UpdateCheckNotice[];
  updateCheckServer?: FakeUpdateCheckServer;
  // An app the test can install. Its ID is unique to the test, so it never meets another test's
  // installation in a shared per-file environment.
  fixtureApp: FixtureApp;
  emailClient: EmailClient;
  ghostAccountOwner: User;
  ghostAccountAuthor: StaffAccount;
  ghostAccountContributor: StaffAccount;
  ghostAccountEditor: StaffAccount;
  ghostAccountSuperEditor: StaffAccount;
  ghostAccountAdministrator: StaffAccount;
  pageWithAuthenticatedUser: {
    page: Page;
    context: BrowserContext;
    ghostAccountOwner: User;
  };
}

function getStableObjectSignature<T extends object>(values?: T): string {
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(values ?? {}).sort(([leftKey], [rightKey]) => leftKey.localeCompare(rightKey)),
    ),
  );
}

function getEnvironmentSignature(identity: EnvironmentIdentity): string {
  return JSON.stringify({
    config: getStableObjectSignature(identity.config),
    labs: getStableObjectSignature(identity.labs),
  });
}

function getSuiteKey(testInfo: TestInfo): string {
  return `${testInfo.project.name}:${testInfo.file}`;
}

function getResolvedIsolation(testInfo: TestInfo, isolation?: 'per-test'): ResolvedIsolation {
  if (testInfo.config.fullyParallel || isolation === 'per-test') {
    return 'per-test';
  }

  return 'per-file';
}

// Service worker requests have no frame, and frame() throws for them.
function frameUrl(request: Request): string {
  try {
    return request.frame().url();
  } catch {
    return 'no frame';
  }
}

async function setupNewAuthenticatedPage(
  browser: Browser,
  baseURL: string,
  ghostAccountOwner: User,
) {
  debug('Setting up authenticated page for Ghost instance:', baseURL);

  // Create browser context with correct baseURL and extra HTTP headers
  const context = await browser.newContext({
    baseURL,
    extraHTTPHeaders: {
      Origin: baseURL,
    },
  });
  revealHiddenEditorChromeIn(context);
  const page = await context.newPage();

  // Sign in through the session API rather than the sign-in form. A UI sign-in
  // boots the admin twice (the form, then a full reload once signed in); this
  // boots it once. The sign-in screens have their own tests.
  const { email, password } = ghostAccountOwner;
  const response = await context.request.post('/ghost/api/admin/session/', {
    data: { username: email, password },
  });
  if (!response.ok()) {
    throw new Error(
      `Signing in as ${email} failed (${response.status()}): ${await response.text()}`,
    );
  }
  await page.goto('/ghost/#/');
  await waitForAdminHome(page);
  debug('Authentication completed for Ghost instance');

  return { page, context, ghostAccountOwner };
}

// Wait for either Analytics header (normal mode) or billing iframe (force upgrade mode)
async function waitForAdminHome(page: Page) {
  const analyticsPage = new AnalyticsOverviewPage(page);
  const billingIframe = page.getByTitle('Billing');
  await Promise.race([
    analyticsPage.header.waitFor({ state: 'visible' }),
    billingIframe.waitFor({ state: 'visible' }),
  ]);
}

async function setupAuthenticatedPageFromStorageState(
  browser: Browser,
  baseURL: string,
  authenticatedSession: PerFileAuthenticatedSessionCache,
) {
  debug('Reusing authenticated storage state for Ghost instance:', baseURL);

  const context = await browser.newContext({
    baseURL,
    extraHTTPHeaders: {
      Origin: baseURL,
    },
    storageState: authenticatedSession.storageState,
  });
  revealHiddenEditorChromeIn(context);
  const page = await context.newPage();
  await page.goto('/ghost/#/');
  await waitForAdminHome(page);

  return {
    page,
    context,
    ghostAccountOwner: authenticatedSession.ghostAccountOwner,
  };
}

async function getInvitationToken(emailClient: EmailClient, email: string): Promise<string> {
  let messages;

  try {
    messages = await emailClient.search({ subject: 'has invited you to join', to: email });
  } catch (error) {
    const detail = error instanceof Error ? `: ${error.message}` : '';
    throw new Error(`No staff invitation email found for ${email}${detail}`);
  }

  const message = messages[0];

  if (!message) {
    throw new Error(`No staff invitation email found for ${email}`);
  }

  const detailedMessage = await emailClient.getMessageDetailed(message);
  const inviteUrl = new URL(extractInviteLink(detailedMessage));
  const token = inviteUrl.pathname.split('/').filter(Boolean).at(-1);

  if (!token) {
    throw new Error(`No invitation token found in URL for ${email}`);
  }

  return token;
}

async function createStaffAccount(
  page: Page,
  emailClient: EmailClient,
  role: AssignableStaffRoleName,
): Promise<StaffAccount> {
  const staffAccountFactory = createStaffAccountFactory(page.request, (email) =>
    getInvitationToken(emailClient, email),
  );

  return await staffAccountFactory.create({ role });
}

/**
 * Playwright fixture that provides a unique Ghost instance for each test
 * Each instance gets its own database, runs on a unique port, and includes authentication
 *
 * Uses the unified E2E environment manager:
 * - Dev mode (default): Worker-scoped containers with per-test database cloning
 * - Build mode: Same isolation model, but Ghost runs from a prebuilt image
 *
 * Optionally allows setting labs flags via test.use({labs: {featureName: true}})
 * and Stripe connection via test.use({stripeEnabled: true})
 */
export const test = base.extend<GhostInstanceFixture & InternalFixtures, WorkerFixtures>({
  // At the end of each worker, sweep the external hosts the suite reached and —
  // when E2E_EGRESS_ENFORCE=1 — fail the worker if any were off the allowlist.
  //
  // The check runs ONCE here, not per test: the server-side DNS log is read with
  // a brief settle (EgressMonitor.collectSettled) to catch fire-and-forget
  // lookups, so we don't pay that cost on every test, and a late or boot-time
  // lookup can't be misattributed to — and fail — an unrelated test. The DNS
  // sidecar sees everything Ghost resolved; the per-test browser listener (page
  // fixture) feeds workerBrowserEgressHosts for the layer it can't see. Printed
  // hosts are what you read out of CI logs to build up EGRESS_ALLOWLIST.
  _egressSummary: [
    async ({}, use, workerInfo) => {
      await use();

      if (!EGRESS_MONITOR_ENABLED) {
        return;
      }

      const print = (label: string, hosts: string[], details?: Map<string, Set<string>>) => {
        if (hosts.length === 0) {
          return;
        }
        // eslint-disable-next-line no-console
        console.log(
          `\n[egress] external hosts ${label} (worker ${workerInfo.workerIndex}):\n` +
            hosts
              .flatMap((host) => [
                `  - ${host}`,
                ...[...(details?.get(host) ?? [])].map((request) => `      ${request}`),
              ])
              .join('\n') +
            '\n',
        );
      };

      let serverHosts: string[] = [];
      try {
        const monitor = (await getEnvironmentManager()).getEgressMonitor();
        if (monitor) {
          serverHosts = await monitor.unexpectedHosts();
        }
      } catch {
        // Best-effort: never fail teardown over a monitor read error.
      }
      const browserHosts = [...workerBrowserEgressHosts.keys()].sort();

      print('resolved by Ghost', serverHosts);
      print('requested by the browser', browserHosts, workerBrowserEgressHosts);

      const unexpected = [...new Set([...serverHosts, ...browserHosts])].sort();
      if (EGRESS_ENFORCE && unexpected.length > 0) {
        throw new Error(
          `Unexpected external egress in worker ${workerInfo.workerIndex}: ${unexpected.join(', ')}\n\n` +
            `Host(s) not on the egress allowlist were contacted during this worker's tests.\n` +
            `If this is expected, add them to EGRESS_ALLOWLIST in helpers/environment/constants.ts.`,
        );
      }
    },
    {
      scope: 'worker',
      auto: true,
    },
  ],

  _testEnvironmentContext: async (
    {
      config,
      isolation,
      labs,
      stripeEnabled,
      stripeServer,
      mailgunEnabled,
      mailgunServer,
      upgradeHostEnabled,
      upgradeHost,
      updateCheckEnabled,
      updateCheckServer,
    },
    use,
    testInfo: TestInfo,
  ) => {
    const environmentManager = await getEnvironmentManager();
    const requestedIsolation = getResolvedIsolation(testInfo, isolation);
    // Stripe, upgrade host and update check tests boot Ghost against a per-test fake server,
    // so they cannot safely participate in per-file environment reuse.
    const resolvedIsolation =
      stripeEnabled || upgradeHostEnabled || updateCheckEnabled ? 'per-test' : requestedIsolation;
    const suiteKey = getSuiteKey(testInfo);
    const stripeConfig =
      stripeEnabled && stripeServer
        ? {
            STRIPE_API_HOST: 'host.docker.internal',
            STRIPE_API_PORT: String(stripeServer.port),
            STRIPE_API_PROTOCOL: 'http',
          }
        : {};
    const mailgunConfig =
      mailgunEnabled && mailgunServer
        ? {
            bulkEmail__mailgun__apiKey: 'fake-mailgun-api-key',
            bulkEmail__mailgun__domain: 'fake.mailgun.test',
            bulkEmail__mailgun__baseUrl: `http://host.docker.internal:${mailgunServer.port}/v3`,
          }
        : {};
    const upgradeHostConfig =
      upgradeHostEnabled && upgradeHost
        ? {
            adapters__upgrade__active: 'HttpUpgradeAdapter',
            adapters__upgrade__HttpUpgradeAdapter__url: `http://host.docker.internal:${upgradeHost.port}`,
          }
        : {};
    const updateCheckConfig =
      updateCheckEnabled && updateCheckServer
        ? {
            updateCheck__url: `http://${await environmentManager.hostGatewayAddress()}:${updateCheckServer.port}`,
            updateCheck__forceUpdate: 'true',
          }
        : {};
    const mergedConfig = {
      ...(config || {}),
      ...stripeConfig,
      ...mailgunConfig,
      ...upgradeHostConfig,
      ...updateCheckConfig,
    };
    const stripe = stripeServer
      ? {
          secretKey: STRIPE_SECRET_KEY,
          publishableKey: STRIPE_PUBLISHABLE_KEY,
        }
      : undefined;
    const environmentIdentity: EnvironmentIdentity = {
      config: mergedConfig,
      labs,
    };
    const environmentSignature = getEnvironmentSignature(environmentIdentity);
    const resetEnvironmentGuard = {
      blocker: null as string | null,
    };

    if (resolvedIsolation === 'per-test') {
      const perTestInstance = await environmentManager.perTestSetup({
        config: mergedConfig,
        stripe,
      });
      cachedPerFileInstance = null;
      cachedPerFileAuthenticatedSession = null;

      await use({
        holder: perTestInstance,
        resolvedIsolation,
        cycle: async () => {
          debug('resetEnvironment() is a no-op in per-test isolation mode');
        },
        getResetEnvironmentBlocker: () => resetEnvironmentGuard.blocker,
        markResetEnvironmentBlocker: (fixtureName: string) => {
          resetEnvironmentGuard.blocker ??= fixtureName;
        },
      });
      return;
    }

    const mustRecyclePerFileInstance =
      !cachedPerFileInstance ||
      cachedPerFileInstance.suiteKey !== suiteKey ||
      cachedPerFileInstance.environmentSignature !== environmentSignature;

    if (mustRecyclePerFileInstance) {
      const nextPerFileInstance = await environmentManager.perTestSetup({
        config: mergedConfig,
        stripe,
      });
      cachedPerFileInstance = {
        suiteKey,
        environmentSignature,
        instance: nextPerFileInstance,
      };
      cachedPerFileAuthenticatedSession = null;
    }

    const activePerFileInstance = cachedPerFileInstance;
    if (!activePerFileInstance) {
      throw new Error('[e2e fixture] Failed to initialize per-file Ghost instance.');
    }

    const holder = { ...activePerFileInstance.instance };
    const cycle = async () => {
      const nextInstance = await environmentManager.perTestSetup({
        config: mergedConfig,
        stripe,
      });

      cachedPerFileInstance = {
        suiteKey,
        environmentSignature,
        instance: nextInstance,
      };
      cachedPerFileAuthenticatedSession = null;

      Object.assign(holder, nextInstance);
    };

    await use({
      holder,
      resolvedIsolation,
      cycle,
      getResetEnvironmentBlocker: () => resetEnvironmentGuard.blocker,
      markResetEnvironmentBlocker: (fixtureName: string) => {
        resetEnvironmentGuard.blocker ??= fixtureName;
      },
    });
  },

  // Define options that can be set per test or describe block
  config: [undefined, { option: true }],
  isolation: [undefined, { option: true }],
  labs: [undefined, { option: true }],
  stripeEnabled: [false, { option: true }],
  mailgunEnabled: [false, { option: true }],
  upgradeHostEnabled: [false, { option: true }],
  updateCheckEnabled: [false, { option: true }],
  updateCheckNotifications: [[], { option: true }],

  stripeServer: async ({ stripeEnabled }, use) => {
    if (!stripeEnabled) {
      await use(undefined);
      return;
    }

    const server = new FakeStripeServer();
    await server.start();
    debug('Fake Stripe server started on port', server.port);

    await use(server);

    await server.stop();
    debug('Fake Stripe server stopped');
  },

  mailgunServer: async ({ mailgunEnabled }, use) => {
    if (!mailgunEnabled) {
      await use(undefined);
      return;
    }

    const server = new FakeMailgunServer();
    await server.start();
    debug('Fake Mailgun server started on port', server.port);

    await use(server);

    await server.stop();
    debug('Fake Mailgun server stopped');
  },

  upgradeHost: async ({ upgradeHostEnabled }, use) => {
    if (!upgradeHostEnabled) {
      await use(undefined);
      return;
    }

    const server = new FakeUpgradeHost();
    await server.start();
    debug('Fake upgrade host started on port', server.port);

    await use(server);

    await server.stop();
    debug('Fake upgrade host stopped');
    if (server.violations.length > 0) {
      throw new Error(server.violations.join('\n'));
    }
  },

  updateCheckServer: async ({ updateCheckEnabled, updateCheckNotifications }, use) => {
    if (!updateCheckEnabled) {
      await use(undefined);
      return;
    }

    const server = new FakeUpdateCheckServer();
    server.configure({ notifications: updateCheckNotifications });
    await server.start();
    debug('Fake update check server started on port', server.port);

    await use(server);

    await server.stop();
    debug('Fake update check server stopped');
  },

  mailgun: async ({ mailgunEnabled, mailgunServer }, use) => {
    if (!mailgunEnabled || !mailgunServer) {
      await use(undefined);
      return;
    }

    const service = new MailgunTestService(mailgunServer);
    await use(service);
  },

  fixtureApp: async ({}, use, testInfo) => {
    // Playwright's test ID already differs for each --repeat-each run; a retry keeps it, so the
    // retry count is added for a retry that reuses the per-file environment.
    const app = new FixtureApp({ appId: `org.ghost.e2e.app-${testInfo.testId}-${testInfo.retry}` });
    await app.start();
    debug('Fixture app started on port', app.port);

    await use(app);

    await app.stop();
  },

  emailClient: async ({}, use) => {
    await use(new MailPit());
  },

  ghostInstance: async ({ _testEnvironmentContext }, use, testInfo: TestInfo) => {
    debug('Using Ghost instance for test:', {
      testTitle: testInfo.title,
      resolvedIsolation: _testEnvironmentContext.resolvedIsolation,
      ..._testEnvironmentContext.holder,
    });
    await use(_testEnvironmentContext.holder);
  },

  resolvedIsolation: async ({ _testEnvironmentContext }, use) => {
    await use(_testEnvironmentContext.resolvedIsolation);
  },

  resetEnvironment: async ({ _testEnvironmentContext }, use) => {
    await use(async () => {
      if (_testEnvironmentContext.resolvedIsolation === 'per-test') {
        debug('resetEnvironment() is a no-op in per-test isolation mode');
        return;
      }

      // Only support resetEnvironment() before stateful fixtures such as the
      // baseURL, authenticated user session, or page have been materialized.
      const blocker = _testEnvironmentContext.getResetEnvironmentBlocker();
      if (blocker) {
        throw new Error(
          `[e2e fixture] resetEnvironment() must be called before resolving ` +
            `"${blocker}". Use it in a beforeEach hook that only depends on ` +
            'resetEnvironment and fixtures that remain valid after a recycle.',
        );
      }

      await _testEnvironmentContext.cycle();
    });
  },

  stripe: async ({ stripeEnabled, baseURL, stripeServer }, use) => {
    if (!stripeEnabled || !baseURL || !stripeServer) {
      await use(undefined);
      return;
    }

    const webhookClient = new WebhookClient(baseURL);
    const service = new StripeTestService(stripeServer, webhookClient);
    await use(service);
  },

  baseURL: async ({ ghostInstance, _testEnvironmentContext }, use) => {
    _testEnvironmentContext.markResetEnvironmentBlocker('baseURL');
    await use(ghostInstance.baseUrl);
  },

  // Create user credentials only (no authentication)
  ghostAccountOwner: async ({ ghostInstance, _testEnvironmentContext }, use) => {
    _testEnvironmentContext.markResetEnvironmentBlocker('ghostAccountOwner');

    // The owner is set up in the snapshot each test database is restored from.
    await use({ ...GHOST_OWNER, email: ghostInstance.ownerEmail });
  },

  ghostAccountAuthor: async ({ pageWithAuthenticatedUser, emailClient }, use) => {
    await use(await createStaffAccount(pageWithAuthenticatedUser.page, emailClient, 'Author'));
  },

  ghostAccountContributor: async ({ pageWithAuthenticatedUser, emailClient }, use) => {
    await use(await createStaffAccount(pageWithAuthenticatedUser.page, emailClient, 'Contributor'));
  },

  ghostAccountEditor: async ({ pageWithAuthenticatedUser, emailClient }, use) => {
    await use(await createStaffAccount(pageWithAuthenticatedUser.page, emailClient, 'Editor'));
  },

  ghostAccountSuperEditor: async ({ pageWithAuthenticatedUser, emailClient }, use) => {
    await use(
      await createStaffAccount(pageWithAuthenticatedUser.page, emailClient, 'Super Editor'),
    );
  },

  ghostAccountAdministrator: async ({ pageWithAuthenticatedUser, emailClient }, use) => {
    await use(
      await createStaffAccount(pageWithAuthenticatedUser.page, emailClient, 'Administrator'),
    );
  },

  // Intermediate fixture that sets up the page and returns all setup data
  pageWithAuthenticatedUser: async (
    { browser, ghostInstance, ghostAccountOwner, _testEnvironmentContext },
    use,
  ) => {
    if (!ghostInstance.baseUrl) {
      throw new Error('baseURL is not defined');
    }

    _testEnvironmentContext.markResetEnvironmentBlocker('pageWithAuthenticatedUser');

    const pageWithAuthenticatedUser =
      _testEnvironmentContext.resolvedIsolation === 'per-file' && cachedPerFileAuthenticatedSession
        ? await setupAuthenticatedPageFromStorageState(
            browser,
            ghostInstance.baseUrl,
            cachedPerFileAuthenticatedSession,
          )
        : await setupNewAuthenticatedPage(browser, ghostInstance.baseUrl, ghostAccountOwner);

    if (
      _testEnvironmentContext.resolvedIsolation === 'per-file' &&
      !cachedPerFileAuthenticatedSession
    ) {
      cachedPerFileAuthenticatedSession = {
        ghostAccountOwner: pageWithAuthenticatedUser.ghostAccountOwner,
        storageState: await pageWithAuthenticatedUser.context.storageState(),
      };
    }

    await use(pageWithAuthenticatedUser);
    await pageWithAuthenticatedUser.context.close();
  },

  // Extract the page from pageWithAuthenticatedUser and apply labs/stripe settings
  page: async ({ pageWithAuthenticatedUser, labs, _testEnvironmentContext }, use, testInfo) => {
    _testEnvironmentContext.markResetEnvironmentBlocker('page');

    const page = pageWithAuthenticatedUser.page;

    // Browser-side egress monitoring (complements the server-side DNS monitor):
    // the Ghost container's resolver can't see requests the browser makes itself
    // (changelog.json, embeds, avatar services, …), so we watch them here and
    // hand off-allowlist hosts to the worker-level sweep (_egressSummary).
    const browserEgressRequests = new Map<Request, { host: string; detail: string }>();
    const onRequest = (request: Request) => {
      let url: URL;
      try {
        url = new URL(request.url());
      } catch {
        return;
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        return;
      }
      if (!isAllowedBrowserUrl(url)) {
        browserEgressRequests.set(request, {
          host: url.hostname,
          detail: `${request.url()} (from ${frameUrl(request)}, in "${testInfo.titlePath.join(' > ')}")`,
        });
      }
    };
    const onResponse = (response: Response) => {
      if (response.headers()[EGRESS_MOCK_RESPONSE_HEADER] === '1') {
        browserEgressRequests.delete(response.request());
      }
    };
    if (EGRESS_MONITOR_ENABLED) {
      page.on('request', onRequest);
      page.on('response', onResponse);
    }

    const labsFlagsSpecified = labs && Object.keys(labs).length > 0;
    if (labsFlagsSpecified) {
      const settingsService = new SettingsService(page.request);
      debug('Updating labs settings:', labs);
      await settingsService.updateLabsSettings(labs);
    }

    const needsReload = labsFlagsSpecified;
    if (needsReload) {
      await page.reload({ waitUntil: 'load' });
      debug('Settings applied and page reloaded');
    }

    await use(page);

    if (EGRESS_MONITOR_ENABLED) {
      page.off('request', onRequest);
      page.off('response', onResponse);
      for (const { host, detail } of browserEgressRequests.values()) {
        const requests = workerBrowserEgressHosts.get(host) ?? new Set<string>();
        if (requests.size < EGRESS_REQUESTS_PER_HOST) {
          requests.add(detail);
        }
        workerBrowserEgressHosts.set(host, requests);
      }
    }
  },
});

export { expect } from '@playwright/test';
