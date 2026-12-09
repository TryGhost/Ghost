# Ghost End-To-End Test Suite

This top-level workspace is Ghost's browser end-to-end test suite. It runs
automated browser tests against a complete, running Ghost instance to verify
critical user journeys across packages and applications. A package's own
Playwright suite is an _acceptance_ suite, not an E2E one — see the
[testing guide](../docs/contributing/testing.md) for how the layers differ.

## Quick Start

### Prerequisites

- Docker and Docker Compose installed
- Node.js installed (pnpm is managed via corepack — run `corepack enable pnpm` first)

### Running Tests

To run the test, within this `e2e` folder run:

```bash
# Install dependencies
pnpm

# All tests
pnpm test
```

### Dev Environment Mode (Recommended for Development)

If `GHOST_E2E_MODE` is unset, the e2e shell entrypoints auto-select:

- `dev` when the Admin dev server from `pnpm dev` or `pnpm dev:docker` is reachable
- `build` otherwise

To use dev mode, start `pnpm dev` before running tests:

```bash
# Terminal 1: Start dev environment (from repository root)
pnpm dev

# Terminal 2: Run e2e tests (from e2e folder)
pnpm test
```

On Linux, start it with `GHOST_DEV_LISTEN=0.0.0.0 pnpm dev`: the test containers
reach it through the Docker bridge, and it only listens on loopback by default.

If infra is already running, `pnpm infra:up` is safe to run again.
For dev-mode test runs, `infra:up` also ensures required local Ghost/gateway dev images exist.
If you want to force a mode, set `GHOST_E2E_MODE=dev` or `GHOST_E2E_MODE=build` explicitly.

### Analytics Development Flow

When working on analytics locally, use:

```bash
# Terminal 1 (repo root)
pnpm dev:analytics

# Terminal 2
pnpm test:analytics
```

E2E test scripts automatically sync Tinybird tokens when Tinybird is running.

### Build Mode (Prebuilt Image)

Use build mode when you don’t want to run dev servers. It uses a prebuilt Ghost image and serves public assets from `/ghost/assets`.

`build:docker` builds the `e2e` target of `Dockerfile.production`, public apps
included. On its own it builds the server and Admin from source; set
`GHOST_E2E_BASE_IMAGE` to layer the current public apps onto an existing Ghost
image instead.

```bash
# From repository root
GHOST_E2E_BASE_IMAGE=<ghost-image> pnpm --filter @tryghost/e2e build:docker
GHOST_E2E_MODE=build pnpm --filter @tryghost/e2e infra:up

# Run tests
GHOST_E2E_MODE=build GHOST_E2E_IMAGE=ghost-e2e:local pnpm --filter @tryghost/e2e test
```

E2E shares the MySQL, Redis and Mailpit containers with `pnpm dev` and only
touches `ghost_e2e_*` databases. Setup and teardown remove the checkout's own
E2E containers and databases. A linked worktree adds a key from its path to
their names and lets Docker pick its gateway ports, so worktrees and the main
checkout can run E2E at the same time. Run one suite at a time per checkout.

CI sets `GHOST_E2E_MYSQL_TMPFS=true` to put build-mode MySQL on tmpfs, which
keeps migrations and snapshot restores fast (`GHOST_E2E_MYSQL_TMPFS_SIZE=4g` adjusts the size).
Don't set it locally while any checkout uses that MySQL: it recreates the
container without their databases.

For a CI-like local preflight (pulls Playwright + gateway images and starts infra), run:

```bash
pnpm --filter @tryghost/e2e preflight:build
```

### Running Specific Tests

```bash
# Run the Admin sign-in test
pnpm test tests/admin/signin.test.ts

# Matching a pattern
pnpm test --grep "homepage"

# With browser visible (for debugging)
pnpm test --debug
```

## Tests Development

See [Writing Browser E2E Tests](../docs/contributing/e2e-testing.md) for the
canonical conventions, Page Object pattern, locator priority, waiting patterns,
and worked examples. This README covers the local workspace, infrastructure,
fixtures, and commands.

The test suite is organized into separate directories for different areas/functions:

### **Current Test Suites**

- `tests/public/` - Public-facing site tests (homepage, posts, etc.)
- `tests/admin/` - Ghost admin panel tests (login, content creation, settings)
- `tests/portal/` - Portal member journey tests

We can decide whether to add additional sub-folders as we add more tests.

Project folder structure can be seen below:

```text
e2e/
├── tests/                      # All the tests
│   ├── public/                 # Public site tests
│   │   └── member-signup.test.ts
│   ├── admin/                  # Admin site tests
│   │   └── signin.test.ts
│   ├── portal/                 # Portal tests
│   ├── global.setup.ts         # Global setup script
│   └── global.teardown.ts      # Global teardown script
├── helpers/                    # All helpers that support the tests, utilities, fixtures, page objects etc.
│   ├── playwright/             # Playwright specific helpers
│   │   └── fixture.ts          # Playwright fixtures
│   ├── pages/                  # Page Object Models, grouped by area
│   │   ├── base-page.ts        # Base class for all page objects
│   │   └── admin/              # e.g. login-page.ts, admin-page.ts
│   ├── environment/            # Ghost container/database lifecycle
│   ├── services/               # Test doubles (fake Stripe, Mailgun, upgrade host, update check, etc.)
│   └── utils/                  # Shared utilities
├── data-factory/               # Test data factories (see its own README)
├── scripts/                    # Infra and runner shell scripts
├── playwright.config.mjs       # Playwright configuration
├── eslint.config.js            # Lint config for the workspace
├── package.json                # Dependencies and scripts
└── tsconfig.json               # TypeScript configuration and path aliases
```

### Global Setup and Teardown

Tests use [Project Dependencies](https://playwright.dev/docs/test-global-setup-teardown#option-1-project-dependencies) to define special tests as global setup and teardown tests:

- Global Setup: `tests/global.setup.ts` - runs once before all tests
- Global Teardown: `tests/global.teardown.ts` - runs once after all tests

### Playwright Fixtures

[Playwright Fixtures](https://playwright.dev/docs/test-fixtures) are defined in `helpers/playwright/fixture.ts` and provide reusable test setup/teardown logic.

The fixtures a test usually reaches for:

- `page` - browser page against this test's Ghost instance
- `pageWithAuthenticatedUser` - the same, already signed in to Ghost Admin
- `ghostAccountOwner` - the owner account's credentials
- `ghostInstance` - the running instance: `baseUrl`, `database` (the worker's, reused by every environment it runs), `port`, `siteUuid`, `containerId`, `instanceId`
- `resolvedIsolation` - `'per-file' | 'per-test'` for the current test
- `resetEnvironment()` - force an environment recycle (see the escape hatch below)
- `fixtureApp` - a small app on a local server for the Apps tests, with a manifest the test can change and an Admin page that connects with the app SDK as built from the checkout, which `pnpm test` builds (`helpers/services/apps`)

The fixture resolves isolation mode per test file:

- Default: per-file isolation (one Ghost environment cycle per file)
- Opt-in per-test: call `usePerTestIsolation()` from `@/helpers/playwright/isolation` at the root of the file
- Forced per-test: any run with `fullyParallel: true`

### Test Isolation

Test isolation is still automatic, but no longer always per-test.

Infrastructure (MySQL, Redis, Mailpit, Tinybird) must already be running before tests start. Use `pnpm dev` or `pnpm --filter @tryghost/e2e infra:up`.

Global setup (`tests/global.setup.ts`) does:

- Cleans up e2e containers and test databases
- Creates a base database, starts Ghost, waits for health, snapshots the DB
- Restores the snapshot into a template database that no Ghost uses

Each worker has one database. A new environment removes the worker's Ghost,
resets that database to the template, gives it a new site UUID and owner email,
then starts Ghost against it and waits for readiness. The reset replaces every
table's rows in one transaction. The worker's first reset, and any reset that
finds the tables, columns or indexes differ from the template, restores the
snapshot instead.

Per-file mode (`helpers/playwright/fixture.ts`) does:

- Creates a new environment at file boundary
- Reuses that environment for tests in the file

Per-test mode (`helpers/playwright/fixture.ts`) does:

- Creates a new environment for each test

Environment identity for per-file reuse:

- `config` participates in the environment identity.
- `labs` participates in the environment identity.
- If either changes between tests in the same file, the shared per-file Ghost environment is recycled before reuse.
- `stripeEnabled` does not participate in per-file reuse. It always forces per-test isolation because Ghost must boot against a per-test fake Stripe server.
- `upgradeHostEnabled` forces per-test isolation for the same reason, with a per-test fake upgrade host.
- `updateCheckEnabled` forces per-test isolation for the same reason, with a per-test fake update-check service.

Fixture option behavior:

- `config`: use for boot-time Ghost config that should get a fresh environment when it changes.
- `labs`: use for labs flags that should get a fresh environment when they change.
- `stripeEnabled`: use for Stripe-backed tests; this always runs each test with a fully isolated Ghost environment.
- `upgradeHostEnabled`: use for Ghost update tests; see [Testing Ghost updates](../docs/contributing/testing-ghost-updates.md).
- `updateCheckEnabled`: use for update-check notice tests. Ghost checks once as it boots, so set what the fake serves with `updateCheckNotifications`, built from `updateCheckNotices` in `helpers/services/update-check`. Those notices come from the update-check service's parity responses, copied into `helpers/services/update-check/fixtures/`; refresh the copy when the service's contract changes.

Escape hatch:

- `resetEnvironment()` is supported only in `beforeEach` hooks for per-file tests.
- Use it only before resolving stateful fixtures such as `baseURL`, `page`, `pageWithAuthenticatedUser`, or `ghostAccountOwner`.
- Safe hook pattern: `test.beforeEach(async ({resetEnvironment}) => { ... })`
- Unsupported pattern: calling `resetEnvironment()` after `page` or an authenticated session has already been created.
- ESLint catches the obvious misuse cases, but the runtime guard in the fixture remains the hard safety check.

Opting into per-test isolation:

- Use `usePerTestIsolation()` from `@/helpers/playwright/isolation` at the root of the file.
- This configures both Playwright parallel mode and the fixture isolation in one call.

Global teardown (`tests/global.teardown.ts`) does:

- Cleans up e2e containers and test databases (infra services stay running)
- With `PRESERVE_ENV=true`, leaves them in place, so each worker's last Ghost and database can be inspected

Modes:

- Dev mode: Ghost mounts source code and proxies assets to host dev servers
- Build mode: Ghost uses a prebuilt image and serves assets from `/ghost/assets`

### Best Practices

1. **Use Page Objects for reusable UI structure and interactions.** Direct semantic locators are fine for small, one-off assertions where a Page Object would not improve reuse or readability.
2. **Add meaningful assertions** beyond just page loads. Keep assertions in tests.
3. **Prefer semantic locators**, such as `getByRole()` and `getByLabel()`. Use stable test IDs when semantic locators are unavailable. Avoid selectors coupled to styling or DOM position.
4. **Clean up test data** when tests modify Ghost state
5. **Group related tests** in describe blocks
6. **Do not use should to describe test scenarios**

## CI Integration

The suite runs in GitHub Actions once a day against `main`, on every release
tag, and on a pull request only when its changes call for it or it carries the
`e2e-tests` label. The
[workflows README](../.github/workflows/README.md#e2e-tests) lists the rules.

Most pull requests therefore merge without CI running these tests. The suite is
still the check that a journey works against the production build, so keep it
current:

- Add or update a test when a change adds or alters a journey the suite covers.
- Run the tests your change touches locally before opening the pull request.
- Add the `e2e-tests` label when a change could break a journey and you want
  the whole suite on the pull request.

A failed daily run posts the failing specs to Slack. Pull request runs don't
post there; they comment on the pull request instead.

### CI Process

1. **Setup**: Ubuntu runner with Node.js and Docker
2. **Build E2E Image**: the `e2e` target of `Dockerfile.production` builds the server, Admin and the public app UMD bundles, which Ghost serves from `/ghost/assets`
3. **Prepare E2E Runtime**: Pull Playwright/gateway images in parallel, start infra, and sync Tinybird state (`pnpm --filter @tryghost/e2e preflight:build`)
4. **Shard Planning**: Split the `main` project's files across shards by recorded duration (`tools/scripts/ci/e2e-shards.ts`)
5. **Test Execution**: Run Playwright E2E tests inside the official Playwright container
6. **Artifacts**: Upload Playwright traces and reports on failure

`main` shards balance on per-file durations that each daily run records into
the Actions cache. A file without a recorded time is estimated from its test
count, so new tests need no setup. The `analytics` project still uses
Playwright's `--shard`.

## Available Scripts

Within the e2e directory:

```bash
# Run all tests
pnpm test

# Start test infra (MySQL/Redis/Mailpit/Tinybird), shared with pnpm dev
pnpm infra:up

# CI-like preflight for build mode (pulls images + starts infra)
pnpm preflight:build

# Debug failed tests (keeps containers)
PRESERVE_ENV=true pnpm test

# Check the fake Stripe server against captured Stripe responses, the fake
# upgrade host against the upgrade protocol fixtures, and that every frontend
# app is served locally rather than from jsDelivr (no infra, ~1s)
pnpm test:fixtures

# Put a Stripe test account into the state fixtures are captured from
pnpm stripe:provision

# Re-capture Stripe fixtures from test mode (needs STRIPE_SECRET_KEY)
pnpm stripe:fixtures

# Re-measure the checkout limits the fake server enforces
pnpm stripe:probe

# Run TypeScript type checking
pnpm test:types

# Lint code and tests
pnpm lint

# Build (for utilities)
pnpm build
pnpm dev           # Watch mode for TypeScript compilation
```

## Stripe fixtures

The fake Stripe server in `helpers/services/stripe/` hand-builds the objects Stripe
would return. Those shapes were originally written from the docs rather than from
Stripe, so nothing checked them against the real API.

`helpers/services/stripe/fixtures/` holds responses captured from Stripe test mode at
API version `2020-08-27`, the version `ghost` pins. `pnpm test:fixtures` asserts
the builders against them, and needs no Ghost, no Docker and no browser.

Two failures are worth catching. A builder emitting a key Stripe does not return means
the fake describes an API that does not exist. A builder omitting a key Ghost reads is
worse, because it is silent: the property access yields `undefined`, the branch behind
it never runs, and the suite stays green.

The same suite checks that the fake refuses requests Stripe refuses. Those constraints
were measured, not read from the docs, because the docs and Stripe's published OpenAPI
spec each disagree with the API on at least one of them.

### Re-capturing

```bash
STRIPE_SECRET_KEY=sk_test_... pnpm stripe:provision   # once per account
STRIPE_SECRET_KEY=sk_test_... pnpm stripe:fixtures
```

Test-mode keys only; a live key is refused.

`stripe:provision` puts the account into the state fixtures are captured from: a tier
product, its Monthly, Yearly and Complimentary prices, and a coupon. The nicknames are
the point, because Ghost's own code matches on them. Capturing runs it first, so the
two commands are only separate when you want to inspect what an account holds.

Both are idempotent and reuse what is already there, since Stripe cannot delete a
product that has prices.

### Capturing a completed checkout

A completed checkout cannot be captured with the above, because Stripe blocks automating
its hosted payment page. `pnpm stripe:fixtures:checkout` does everything either side of
the payment and asks for one card entry:

```bash
STRIPE_SECRET_KEY=sk_test_... pnpm stripe:fixtures:checkout
```

It prints a Checkout URL, waits, then captures the completed session once you have paid
with `4242 4242 4242 4242`. Shipping address, tax ID and custom field collection are all
requested on the same session, so one payment captures every shape the API cannot give
us. Fill all of them in, or the fields come back null and the fixture answers nothing.

The event envelope is deliberately not captured. An Event is an immutable snapshot
rendered at the account's default API version when it was created, and fetching it with a
pinned client does not re-render it. Ghost pins its webhook endpoint to the same version
its client uses, so what Ghost receives and what the API can hand back are different
renderings: at Stripe's current default the shipping address moves to
`collected_information.shipping_details`, which Ghost never sees. Ghost reads only
`event.type` and `event.data.object`, so the envelope carries nothing worth pinning.

The same difference applies to `stripe listen`, which `pnpm dev:stripe --listen` uses:
it renders events at the account default too. The default `pnpm dev:stripe` lets Ghost
register its own pinned endpoint, so it receives the payloads production receives (see
[Stripe testing](../docs/contributing/testing-stripe.md#receive-production-shaped-webhooks)).

## Resolving issues

### Test Failures

1. **Screenshots**: Playwright captures screenshots on failure
2. **Traces**: Available in `test-results/` directory
3. **Debug Mode**: Run with `pnpm test --debug` or `pnpm test --ui` to see browser
4. **Verbose Logging**: Check CI logs for detailed error information

### Sign-in page never renders on Linux

If tests time out waiting for the admin sign-in form and the trace shows
requests failing with `net::ERR_NETWORK_CHANGED`, Chrome is reacting to Docker
giving a new Ghost container's host-side network interface an IPv6 link-local
address, about 1.5s after the container starts. CI avoids this by disabling IPv6
on new interfaces before the tests run; do the same locally:

```bash
sudo sysctl -w net.ipv6.conf.default.disable_ipv6=1
```
