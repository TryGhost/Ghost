# Testing Ghost

Ghost has several test suites across the monorepo. Start with the suite closest
to the behavior you changed, then run the broader checks before submitting your
pull request.

## Default Check

From the repository root, run:

```bash
pnpm check
```

This is the default one-stop command for formatting checks, linting, and
testing. It runs `pnpm format:check`, `pnpm lint`, and then `pnpm test`, which
runs every workspace's `test:unit` and `test:types` targets.

`pnpm check` does not run app acceptance suites or the Playwright browser
end-to-end suite. Run them separately when your change affects that area.

On an 8 GB machine that is also running Ghost, such as an Amp orb, run the
[affected-project check](#check-on-an-8-gb-machine-running-ghost) instead.

## Choose a Test Suite

Put tests as close as possible to the code and behavior under test:

- **Unit tests** cover a function, component, or package in isolation. Most
  workspaces use Vitest and expose a `test` or `test:unit` target. App tests
  under `clients/` assert with Vitest's `expect`; Ghost Core, the packages and
  Koenig assert with `node:assert/strict`.
- **Ghost Core integration tests** cover interactions between server modules
  and live against a test database. They live in `ghost/test/integration/`.
- **Ghost Core server E2E tests** exercise the server, frontend rendering,
  webhooks, and APIs against a running Ghost instance and test database. They
  live under `ghost/test/e2e-*/`. These are Vitest suites, not browser
  tests. See the [Ghost Core E2E guide](../../ghost/test/README.md) for the
  request agents, fixtures, mocks, and snapshot helpers.
- **App acceptance tests** exercise an individual app through its UI. The
  framework and command vary by app, so use that workspace's
  `test:acceptance` target.
- **Browser E2E tests** use Playwright to cover complete journeys across Ghost
  Admin and the public site. They live in `e2e/`. See
  [Writing Browser E2E Tests](e2e-testing.md) for conventions and examples.

When a regression crosses several layers, prefer a focused test at the lowest
layer that proves the fix. Add a broader acceptance or browser E2E test when the
integration between layers is itself the behavior being protected.

## Write Useful Tests

- Test observable behaviour rather than private implementation details. A
  refactor that preserves behaviour should not require unrelated test changes.
- Use the smallest test boundary that provides confidence. Unit tests should
  not boot Ghost or use a database; use an integration or server E2E test when
  the database, HTTP boundary, or interaction between modules is the behaviour.
- Set up only the data relevant to the scenario. Prefer existing fixtures and
  factories over large shared datasets or dependencies on another test.
- Never call a real external service from an automated test. Use the suite's
  existing fake service, mock, or request interceptor and make its expectations
  specific enough to catch the wrong method, path, payload, or request count.
- Keep time, randomness, environment, and ordering deterministic. Restore
  modified globals, timers, mocks, configuration, and singleton state.
- Assert the result a user or caller depends on, including important side
  effects. Avoid assertions that merely repeat how the implementation works.

For async ordering, hold a collaborator's promise pending and assert that the
next operation cannot start until it settles. Do not assume a single
`await Promise.resolve()` advances an async chain far enough: an additional
harmless await can change the number of microtasks. Observe a readiness signal;
in Node tests, yielding an event-loop turn with `setImmediate()` can let the chain
reach the held promise without counting microtasks. Check that a missing required
await fails the test and an extra harmless await still passes.

Snapshot tests are useful for stable, structured output, but a generated
snapshot is not proof that the output is correct. Review every changed snapshot
before committing it and add focused assertions for behaviour that should be
obvious to a reader.

## Coverage

Coverage helps find code that a test never exercises; it does not replace
meaningful assertions. Ghost Core uses Vitest's V8 coverage provider. CI applies
separate Vitest thresholds to the integration and server E2E lanes, then uploads
both under Codecov's single `e2e-tests` project alongside Admin coverage. The
Vitest configuration contains the lane thresholds, provider, and excluded files;
`.github/codecov.yml` contains Codecov's project threshold.

Do not work towards an assumed repository-wide percentage. Add the tests needed
to protect the changed behaviour and treat an unexpected coverage reduction as
a prompt to inspect what is missing.

To inspect Ghost Core unit coverage locally, run:

```bash
cd ghost
pnpm test:unit --coverage
```

The HTML report is written to `ghost/coverage/index.html`.

For physical-device testing and URL configurations such as HTTPS,
subdirectories, or a separate Admin origin, see
[Testing development URLs and devices](testing-development-urls.md).

For provider-backed development and the test doubles used by browser tests, see
[Email testing](testing-email.md), [Stripe testing](testing-stripe.md) and
[Testing Ghost updates](testing-ghost-updates.md).
For repeatable local datasets, see [Working with test data](test-data.md).

## Run Focused Tests

Nx can run a target for one workspace from the repository root:

```bash
pnpm nx test <project-name>
pnpm nx test:types <project-name>
pnpm nx test:unit <project-name>
pnpm nx test:acceptance <project-name>
```

Run all package typechecks with `pnpm test:types`. CI runs this as a dedicated
affected-project task, separately from unit tests.

Check the workspace's `package.json` or list its Nx targets when you are unsure
which targets it provides:

```bash
pnpm nx show project <project-name>
```

For Ghost Core, prefer its Nx targets from the repository root. They prepare
workspace builds and Core assets before running the suite or selected files:

```bash
pnpm nx run ghost:test:unit
pnpm nx run ghost:test:integration
pnpm nx run ghost:test:e2e

pnpm nx run ghost:test:unit test/unit/path/to/test.test.js
pnpm nx run ghost:test:integration test/integration/path/to/test.test.js
pnpm nx run ghost:test:e2e test/e2e-api/admin/integrations.test.js --maxWorkers=1
pnpm nx run ghost:test:types
```

`pnpm bootstrap` installs dependencies but does not build workspace packages or
Core's card assets. Direct Vitest and `pnpm test:single` commands from `ghost/`
load workspace packages from their `src/` through the `source` export
condition, so they need only the card assets (`pnpm build:assets`). TypeScript
reads packages' `build/` declarations, so run the type check through Nx, which
rebuilds them; a direct `tsc` after switching branches can report errors from
another branch's `build/`. The same applies to a package whose tests build it,
such as `@tryghost/app-sdk`: run them with `pnpm nx run <project>:test:unit`.
Compiling Core with `build:tsc` is unnecessary for source tests and leaves
adjacent JavaScript files that can shadow later TypeScript edits in CommonJS
imports.

### Unit test order

Ghost Core's unit files share one module registry per worker, so state a file
leaves behind, such as a stub, a config override, a registered Handlebars helper
or an initialized service root, is still there for whichever file runs next. A
test must also not rely on another test in its file having run first. CI runs
the unit suite in a shuffled order, files and the tests inside them, to catch
both.

The shuffle uses one seed per CI run, which Vitest prints near the top of the
unit test output:

```text
Running tests with seed "19283746501"
```

To rerun that order locally, pass the same seed. The seed isn't part of Nx's
cache key, so skip the cache or Nx replays an earlier result:

```bash
GHOST_UNIT_TEST_SEED=19283746501 pnpm nx run ghost:test:unit --skip-nx-cache
```

Re-running the CI job keeps the seed, so it fails the same way until the order
dependency is fixed. Fix it in the test that leaks or relies on state: restore
what it changes in `afterEach` or `afterAll`, and set up what it needs in its
own `beforeEach`.

From `ghost/`, `pnpm test:all` runs Ghost Core's unit, integration, server E2E,
type and lint commands after its prerequisites have been prepared.

Watch mode at the repository root covers unit tests across the workspace:

```bash
pnpm test:watch
```

To watch a single database-backed Ghost Core file, point Vitest at the database
configuration explicitly:

```bash
cd ghost
pnpm exec vitest -c vitest.config.db.ts test/integration/path/to/test.test.js
```

Ghost Core's database-backed suites use MySQL locally and in CI. Start the
development services with `pnpm dev` before running them locally. Tests for
optional Redis and object-storage adapters skip when their services are not
available; start the relevant development services when you need to exercise
those adapters.

If E2E tests fail with `ECONNREFUSED 127.0.0.1:3306`, start the development
server with `pnpm dev`.

## Limit Parallel Workers

Ghost Core's database-backed suites boot a Ghost per worker, and the Admin
acceptance and browser E2E suites drive a browser per worker. Each sizes its
workers as if it had the machine to itself, so tests running in several
worktrees at once can exhaust memory.

Set `GHOST_TEST_MACHINE_SHARE` in your shell profile to the share of the
machine one test run may use, such as `0.5` when two worktrees run tests at
once. Each suite scales its workers to that share by what its workers cost, so
the suites split the machine instead of each taking all of it.
`TEST_WORKERS_COUNT` sets an exact worker count instead.

### Check on an 8 GB Machine Running Ghost

On a machine with about 8 GB of memory and no swap that is also running
`pnpm dev`, such as an Amp orb, `pnpm check` runs out of memory and is killed.
The idle development stack uses about 2.4 GB, and `pnpm test` runs four Nx
tasks at once that need about 6.5 GB more; Admin's ESLint run alone needs about
2.9 GB and its unit suite about 2.5 GB.

There, check only the projects your branch affects, one task at a time, and
leave the full `pnpm check` to CI:

```bash
pnpm format:check && pnpm lint:oxlint && pnpm lint:boundaries &&
  pnpm lint:dependencies && pnpm lint:packages && pnpm lint:versioning &&
  pnpm lint:docs &&
  pnpm nx affected -t lint test:unit test:types --base=origin/main --parallel=1
```

The first lines run the repository-wide checks from `pnpm lint`, each in
under 1.2 GB. The last line runs the project targets of `pnpm lint` and
`pnpm test` for affected projects only.

With the development stack running, this check on an Admin change peaked at
about 6.7 GB of 8 GB. Under that load a slow test can exceed its timeout; rerun
a failing file on its own before treating the failure as real.

## Run Browser E2E Tests

The browser suite needs its test infrastructure running. For the normal
development flow, keep `pnpm dev` running in one terminal and run the suite from
another:

```bash
# Terminal 1, from the repository root
pnpm dev

# Terminal 2, from the repository root
pnpm test:e2e
```

Run a specific file or match a test title by passing Playwright arguments. For
example, the first command runs the existing Admin sign-in test:

```bash
pnpm test:e2e tests/admin/signin.test.ts
pnpm test:e2e --grep "publish a post"
```

Use `pnpm test:e2e:debug` for Ghost E2E debug logs. See the
[E2E workspace README](../../e2e/README.md) for infrastructure modes, test
isolation, fixtures, and debugging, and
[Writing Browser E2E Tests](e2e-testing.md) for test conventions, selectors,
and Page Objects.

## Diagnose Flaky Tests

A test is flaky when the same code and inputs can produce different results.
Do not assume a passing retry means the test is harmless: the nondeterminism can
come from application code as well as the test.

Common causes include:

- state shared between tests through a database, file, port, global, mock, or
  singleton;
- tests that depend on execution order or data created by another test;
- fixed delays and assertions that run before an asynchronous operation has
  reached an observable state;
- uncontrolled time, randomness, timezone, network access, or external
  services;
- parallel tests competing for the same resource;
- a large module graph first loaded inside a test or hook, where the load counts
  against its timeout, rather than as the file is imported, where none applies;
  and
- a race or other nondeterminism in the application code itself.

1. Re-run the smallest affected file or test, then run its containing group to
   check for leaked state or order dependence.
2. Read the first failure rather than relying on a later retry. Browser E2E
   tests have retries disabled and retain a Playwright trace on failure.
3. Reproduce with the same concurrency, timezone, service availability, and
   isolation mode as the failing environment where those factors are relevant.
4. Replace fixed delays with an observable state change. Use fake clocks for
   time-dependent code and explicit fixtures for random or environment-derived
   values.
5. Check that each test owns its data and restores mocks, timers, globals, and
   configuration. Cleanup belongs in suite hooks that still run when an
   assertion fails.
6. Fix the underlying race or isolation failure. Do not add a retry or increase
   a timeout unless the operation is genuinely allowed to take longer.

For browser failures, use `pnpm test:e2e --debug`, the retained Playwright trace,
or the preserved-environment workflow in the E2E documentation. Remove debugging
changes before committing.

## Run Editor Acceptance Tests

The editor's acceptance specs live in
`clients/admin/src/editor/*.acceptance.test.tsx` and run in Vitest Browser Mode
through `pnpm nx test:acceptance @tryghost/admin`. See
[the editor's README](../../clients/admin/src/editor/README.md) for the harness
helpers and conventions they use.

## Before Opening a Pull Request

Run `pnpm check` to ensure everything works, or the
[affected-project check](#check-on-an-8-gb-machine-running-ghost) on an 8 GB
machine running Ghost. Also run the relevant browser E2E
or app acceptance suite when your change affects those areas.

If a full suite is impractical locally, run the most relevant focused tests and
state exactly what you ran in the pull request.
