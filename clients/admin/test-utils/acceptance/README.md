# Acceptance tier

Full-app tests: the **real admin app** (the same provider stack as `src/main.tsx`) booted in a **real Chromium** instance via Vitest Browser Mode, against a **fake Ghost Admin API** — a simplified working implementation served in-browser through MSW, the same test-double family as e2e's fake-stripe-server and fake-mailgun-server. The shell's boot chrome (settings/config/site/me, sidebar members count, active theme, the ghost.org changelog feed) is handled by default — specs never mention it.

CI uploads Vitest's JSON report at
`clients/admin/test-results/acceptance-<shard>.json` for both passing and failing
runs: in the `app-acceptance-reports` artifact when the suites run on Nx Cloud
workers, and in `admin-acceptance-results-<shard>` artifacts on GitHub runners. Each shard's GitHub Actions summary shows test counts, elapsed suite time,
failed tests, and the slowest files and tests. Use the JSON report's suite
start/end times and assertion durations to compare shard work, identify slow
journeys, and investigate timeouts. A failure alone does not prove flakiness;
compare repeated runs of the same commit. Console output stays minimal.
Failure screenshots go in the same `app-acceptance-reports` artifact on Nx
Cloud workers, and in `admin-failure-screenshots-<shard>` on GitHub runners.

`--shard` splits files by their duration in `timings.json`, so the slowest files
spread across shards; a file missing from it counts as the median. Refresh it
when shard times drift apart. Empty `clients/admin/test-results/`, put the JSON
reports of every shard of one run in it, then from `clients/admin`:

```bash
jq -s '[.[].testResults[] | {key: (.name | sub(".*/clients/admin/"; "")), value: (((.endTime - .startTime) / 1000) | round)}] | sort_by(.key) | from_entries' test-results/acceptance-*.json > timings.tmp.json && mv timings.tmp.json test-utils/acceptance/timings.json
```

Local runs also write the JSON report: `test-results/acceptance.json`, or
`test-results/acceptance-<shard>.json` from a shard target. A successful Nx
cache hit restores the report for the requested shard, so CI summaries and
artifacts remain available when the browser suite is reused. Report timings
describe the original execution; use `--skip-nx-cache` when measuring a new run.

## Anatomy of a spec

Use [`src/tags/tags.acceptance.test.tsx`](../../src/tags/tags.acceptance.test.tsx) as the happy-path template, and [`src/whats-new/whats-new.acceptance.test.tsx`](../../src/whats-new/whats-new.acceptance.test.tsx) as the worked example for the escape hatches (boot override, external feed, non-browse admin endpoint).

- **Given** — declare the world with builders + a resource fake: `fakeTags([tag({name: "News"})])`. A resource fake returns a **capture** — a record of every request it served (`.lastRequest`, `.requests`) — bind it (`const membersApi = fakeMembers(...)`) only when the spec asserts outgoing requests.
- **When** — `await renderAdminApp("/tags")`, then gesture through the screen helper (`tagsScreen.internalTab().click()`).
- **Then** — three assertion idioms, plus one documented fallback:

| Asserting         | Idiom                                                                                                                                                                |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Element state     | `await expect.element(locator).toBeVisible() / toMatchTextContent() / toHaveAttribute()`                                                                             |
| Element counts    | `await expect(locator).toHaveCount(n)`                                                                                                                               |
| Captured requests | `await expect(membersApi).toHaveSentFilter("label:[VIP]")` / `toHaveSentSearch(...)` — string for an exact match against the decoded param, RegExp for a partial one |
| Edited settings   | `await expect(settingsApi).toHaveEditedSettings([{key: "title", value: "New title"}])` — exact settings in the latest `PUT /settings/` payload; order-independent    |
| Saved post fields | `await expect(saveApi).toHaveSavedFields({slug: "new-slug"})` — waits for the write and asserts the named fields of the latest post/page payload, deep-equal per key |

The request matchers assert against the **latest** captured request; inspect `capture.requests` for history. For anything they don't cover — other captured fields (`url`, `order`, `page`, `limit`), payload bodies, the current URL — fall back to raw polling:

```ts
await expect.poll(() => membersApi.lastRequest?.limit).toBe(100);
await expect.poll(currentRoute).toBe("/members");   // URL assertions
await expect.poll(() => document.documentElement.classList.contains("dark")).toBe(true);   // DOM state no locator reaches
```

**The URL leads the app.** `currentRoute` reads the address bar, which the browser updates before the router has re-rendered — so a route assertion says where the app is going, not what is on screen. That is fine for asserting the URL, and wrong as a cue to act: after `window.history.back()` or a dialog close, wait for the screen itself (`await expect(dialog).toHaveCount(0)`, `await expect.element(dialog).toBeVisible()`). A spec that reopens the same dialog, or dismisses a confirmation and triggers it again, will otherwise act on the instance that is on its way out — the click lands, the departing copy takes it, and nothing happens.

**Unsaved-changes guards.** Typing into a dirty screen arms its navigation guard through a chain of passive effects, so a spec that navigates straight after a `fill` races the guard and an unguarded navigation just goes through. Wait for the guard itself, never for a frame count: `await expect.poll(unsavedChangesGuarded).toBe(true)` before the click or `window.history.back()`.

**One render per test.** Each `renderAdminApp` gets a fresh QueryClient, which it resolves with for a wait nothing on screen can show, and the fake API resets between tests — there is no reload. State that would be persisted on a real server (user preferences, settings) is _represented_ by boot overrides; a journey that genuinely needs persistence across reloads belongs in `e2e/`.

**Host page.** `renderAdminApp` mounts into a stand-in of the production host page (the `react-admin` body class + `#root` from index.html), so the shell's viewport-bounded grid applies and scroll-driven behaviors — virtualized lists, infinite paging — work like production.

**What can't port.** UI fed by a cross-origin frame's `postMessage` reports (the billing app's subscription state) needs a stand-in origin; see `billing.acceptance.test.tsx` for the fake-frame helpers before reaching for `e2e/`.

## The 418 loop

Don't guess the app's network graph — run the test, the 418 names what's missing. Any request no fake handles is served a 418 (admin API paths _and_ known external origins like ghost.org) and fails the test in `afterEach`, listing the request and the currently faked routes. Declare admin API requests with a resource fake or a `renderAdminApp` boot override, external URLs with `fakeEndpoint(method, url, response)`; `allowUnhandledRequests()` opts a single test out.

**Embedded apps.** MSW cannot see iframe navigations, so an external frame gets a 418 page (no network) unless the spec declares `fakeFrameOrigin(origin, html)`. The stand-in HTML can script an embedding protocol with `window.parent.postMessage`; see `src/migrate/migrate.acceptance.test.tsx`. `fakeFrameFile(url, body, contentType)` answers one file a framed page loads, such as a stylesheet. `holdFrameLoads(origin)` holds back the pages served to frames on `origin` until the spec calls the release function it returns. `watchNewTabs(origin)` answers the tabs a page opens to `origin` with an empty page and closes them; the function it returns gives the addresses that tabs to every watched origin opened at.

**Site page previews.** With `isolatedPreviews`, theme previews render through Koenig's embed renderer on its own origin, and show an error without one. `servePreviewRenderer()` serves the renderer at `PREVIEW_RENDERER_ORIGIN` and returns the config fields to pass as `renderAdminApp`'s `config`.

**Installed apps' pages.** An app's page uses the bridge, so `appFramePage(flags)` builds one for `fakeFrameOrigin` on the real app SDK (`app-frame-stand-in.ts`). The `bundleFrameScript` command bundles that script, because the frame can't load anything from the test server. The page loads the SDK's built bundle, the same one apps load. The `bundleAppSdk` command builds it with the SDK's own build config, as `pnpm build` writes it to `packages/app-sdk/dist/`, so the specs always run the SDK as built from the checkout, without waiting for a separate build. A spec acts as the app through the page's hooks with `callAppFrame(origin, hook, ...args)`, and reads what Admin sent it with the `state` hook. The SDK refuses a bad path or place before Admin sees it, so specs of Admin's own checks frame `appFramePage(flags, 'raw')` instead (`app-frame-raw.ts`, which uses the bridge without the SDK) and send Admin anything with `callHostRaw(origin, name, ...args)`. `fakeAppPage(installation)` in `src/apps/apps.test-utils.ts` fakes the Ghost requests that opening an app makes: the session start, which returns the installation, and the installation read, which only runs when the tab becomes visible again, to check whether the session has ended. See `src/apps/apps.acceptance.test.tsx`. `reloadFrame(origin)` and `postFrameForm(origin, action)` give the frame a new document, as the page's own reload or form would. The frame's lifecycle alone (how long a page gets to start, retries, new documents started in place, reloads, the limit on short-lived documents, and which changes are sent to the app but never echoed back) is unit-tested against a fake frame in `src/apps/lib/app-frame-session.test.ts`.

**Code that fails to load.** `failModuleLoads(pathEnd)` fails the browser's requests for a module as a dropped connection would, so its dynamic import rejects. The browser keeps that module failed for the rest of the spec file, and every signed-in render preloads some modules (the search modal, the editor), so a spec that fails one of those needs a file of its own. `holdModuleLoads(pathEnd)` holds a module back instead, as a slow connection would. A navigation to a route the module serves stays pending until the spec calls the release function it returns. It can only hold a module that no earlier spec in the file loaded.

**Cross-app navigation.** When a spec asserts only the shell's behavior and a navigation mounts another app (settings, ActivityPub), don't fake that app's boot graph: `allowUnhandledRequests()` with a one-line constraint comment ("the settings app owns its request graph") is the sanctioned pattern.

When your area calls a new external origin, add it to `EXTERNAL_URL_BLOCKLIST` in `worker.ts` so a forgotten fake fails the test instead of hitting the real network from CI. `fakeEndpoint` serves JSON bodies only — point fixture image URLs at a non-blocklisted host (they bypass the worker) rather than faking them.

**THE RULE:** fakes never implement NQL — declare the response and assert the outgoing filter string instead (see the doc comment in `resources.ts`).

## The boot table

The shell requests handled by default (`boot.ts`): `browseSettings`, `browseSegments`, `browseConfig`, `browseSite`, `browseMe`, `browseMembersCount`, `browseMemberCustomFieldDefinitions`, `browseNotifications`, `browseActiveTheme`, `browseThemes`, `editUserPreferences`. A **boot override** replaces the response of one named entry for one test (the entry's method/path stay fixed):

```ts
// Labs flags (sugar for lockstep settings + config overrides; merges into
// any browseSettings/browseConfig boot override, named flags winning):
await renderAdminApp("/tags", {labs: {someFlag: true}});
await renderInApp(<MyComponent />, {labs: {admin7Mobile: true}});

// The editor's autosave debounce, injected as a test-only `/config/` key, so a
// save that lands proves it was sent without waiting (`withoutAutosave()`), or
// autosave fires at once (`withFastAutosave()`):
await renderAdminApp("/editor/post/abc123", withoutAutosave());

// Router state the screen would have been navigated to with, e.g. the editor
// opened from an analytics screen:
await renderAdminApp("/editor/post/abc123", {locationState: {editorReturn: "/analytics"}});

// Persisted user state, e.g. what's-new preferences:
const me = currentUserResponse();
me.users[0].accessibility = JSON.stringify({whatsNew: {lastSeenDate: "2025-01-01T00:00:00.000Z"}});
await renderAdminApp("/tags", {boot: {browseMe: {response: me}}});
```

Boot responses are STATELESS — a canned reply per request, nothing is stored — with two exceptions. `editUserPreferences` echoes the PUT's user fields back, because the framework replaces its cached current user with that response (a canned reply would silently wipe every preferences write). Saved views are stored, as described next.

The fake stores saved views in `shared-views.ts`, in the two places Ghost keeps them. The views of the posts and pages lists are entries of the `shared_views` setting, which `/settings/` serves: a `shared_views` saved through `fakeEditSettings` replaces that value for the rest of the test, in later `GET /settings/` responses and the PUT's own echo too. The saved member views are segments, which `/segments/` serves from a store of their own, each with the id and the slug it was given when it was added, which it keeps. Ghost doesn't read the setting for member views, and neither does the fake. Seed saved views of every kind with `withSavedViews(...)`: the fake stores the member views among them as segments and the rest in the setting.

## Faking a resource that has no fake yet

For a **browse endpoint** (`GET /<resource>/`), add a resource fake in `resources.ts` with `defineResource({resource, semantics})` and pick its semantics honestly:

- `{kind: "passthrough"}` — serves exactly the declared entities, never interprets the query. Right for NQL-filtered lists; per-request responses are declared with a function of the parsed query.
- `{kind: "declared-query", covers, select}` — implements _trivial declared_ behaviors only (a field match, page/limit slicing); any filter component outside `covers` 418s instead of silently serving the full world.

For a **one-off endpoint** (stats subpaths, settings chrome, a mutation the spec asserts on), use `fakeAdminEndpoint(method, apiPath, response)` — it enters the route listing, returns a capture, and `response` may be a function of the captured request (`({body}) => body` is an honest echo). A `Response`, given or returned by the function, is served as it is, so a status can depend on the request.

## Faking Tinybird (web analytics)

The analytics views fetch a JWT from the Admin API (`GET /tinybird/token/`) and then query Tinybird pipe endpoints on an external origin directly — both legs are faked (`tinybird.ts`). Boot with `renderAdminApp(route, {boot: webAnalyticsBootOverrides()})` to switch web analytics on (`config.stats` + the `web_analytics_enabled` setting move in lockstep, like the `labs` sugar), declare the token with `fakeTinybirdToken()` and each pipe the view queries with `fakeTinybirdPipe("api_kpis", inputs)`. Admin stats endpoints use the matching `fakeAdminStats` methods.

Both interfaces build complete response rows from `@tryghost/test-data`: tests supply scenario-defining context (for example a KPI's `date`, top content's `pathname`, or a post's ID) and only the metric overrides they exercise. Incidental fields default to neutral values and correlated fields such as rates are derived when the API contract makes that relationship authoritative. Time, path, identity, and filter dimensions are deliberately never invented because they determine whether a row belongs in the requested analytics window.

The pipe capture exposes each request's query params (`site_uuid`, `date_from`, filters) for outgoing-query assertions; THE RULE applies — these are aggregate response fakes, so pipes serve the declared rows unfiltered rather than trying to reimplement Tinybird. Event-level fixtures such as a future page-hit builder must require their timestamp and pathname and would need a request-aware resolver before they could exercise lookback behavior. Undeclared pipes 418 via the `TINYBIRD_ORIGIN` blocklist entry.

## Screen helpers

Per-area locator vocabulary lives in `src/<area>/<area>.screen.ts` (e.g. `membersScreen`): locator factories + multi-step gestures, **no assertions**. Selector strings come from the shared per-area registry modules — flat named constants imported via `@tryghost/test-data/selectors/<area>` (e.g. `import {repliesMetric} from "@tryghost/test-data/selectors/comments"`, or `import * as sel from ...` when a file uses many) — the same strings the e2e page objects use, so both tiers break together when the UI changes. Testid constants are the camelCase of the testid string itself (`"replies-metric"` → `repliesMetric`); accessible-name constants carry their element kind or a `Label` suffix (`newTagLink`, `searchLabel`); bare text fragments end in `Text`. The modules are deliberately not re-exported from the package root — flat names collide across surfaces.

**Row scopes.** A helper that identifies a repeated row returns a _scope_: the row locator itself, augmented with factories for the row's parts — `commentsScreen.threadRow(id).repliedToLink()`. Never write a helper that takes another helper's locator as an argument; scopes keep call sites at one nesting level, reading left-to-right, and the scope is still a locator, so all three assertion idioms work on it unchanged (`await expect.element(commentsScreen.commentRow("…")).toBeVisible()`).

Adding a new screen:

1. Give the component semantic roles/labels; add `data-testid` attributes only where no accessible locator exists.
2. Add a selectors module under `packages/testing/test-data/src/selectors/<area>.ts` — flat named string constants only, no wrapper object, not exported from the package index (the `./selectors/*` subpath serves it).
3. Add `src/<area>/<area>.screen.ts` consuming the registry via the global `page` from `vitest/browser`.
4. Point the e2e page object at the same registry constants (locator code stays Playwright-native).

> **Follow-up:** the registry is the interim single source. The end-state is app-owned selector modules — testids only; accessible names stay product copy, asserted as users see it — consumed by the components AND both test tiers, pending an import surface and an e2e dependency-cost check. Until then, component source remains the source of truth and the registry mirrors it.

## Component tier

`*.component.test.tsx` specs run in the same browser config, against the same fake API and the same provider stack minus the router — they just mount one component instead of the whole app. There is no route, so `useNavigate` and `useLocation` throw and `currentRoute()` has no meaning here. `renderInApp(subject)` mounts a subject under the app's providers; `InAppProviders` is that same stack as a `renderHook` wrapper. The boot table serves the shell lookups here exactly as it does for `renderAdminApp`.

Reach for it when the behaviour under test is a component's own — a modal's steps, a hook's loading boundary — and going through the app would only add route setup. A component spec **must not boot the app or depend on a route**: no `renderAdminApp`, no URL assertions, no navigation between screens. Behaviour that needs the shell, a route, or a second screen is an acceptance spec.

Specs never build their own QueryClient or framework props. The stack comes from the harness, so the caching and retry behaviour under test is the app's own. Pass Labs flags through `renderInApp(subject, {labs: {admin7Design: false}})` when a component needs a particular presentation. Without an override, Shade keeps its standalone defaults. Row contract tests cover both presentations. Test Admin's routing and Labs wiring through `renderAdminApp` with an explicit `labs` override.

## Running

```bash
cd clients/admin
pnpm test:acceptance                               # run once
pnpm test:acceptance:watch                         # watch mode
pnpm test:acceptance:watch -- --browser.headless=false   # headed, watch the browser
```

CI splits this suite into four shard targets. To reproduce one from the
repository root, including dependency builds:

```bash
pnpm nx run @tryghost/admin:test:acceptance:shard-1   # through shard-4
```

Running without `--shard` still runs the full suite.

The suite runs in Chromium. Where behaviour differs between engines, such as how
preview frames are isolated, run the tests in Firefox and WebKit too. Install
those browsers once, then name them:

```bash
pnpm exec playwright install firefox webkit
ACCEPTANCE_BROWSERS=chromium,firefox,webkit pnpm test:acceptance src/shared/preview-frame/
```

## Debugging

- Runs print a final summary and failure details, including console output from failing tests, locally and in CI. To see all console output and individual test results, run `pnpm test:acceptance --silent=false --reporter=verbose` (optionally add a test file path). The same flags work with `test:acceptance:watch`.
- **Failure screenshots** land in `.vitest/attachments/failure-screenshots/` (gitignored), the fastest way to see what actually rendered.
- **418 bodies** name the unhandled request and list what is faked.
- There are **no Playwright traces** in this tier — a spec that needs trace-level debugging belongs in `e2e/`.

## Known limitations

- **5xx boot overrides leave a retry ticking.** The framework's fetch layer retries `ServerUnreachableError`/`MaintenanceError` (503)/`TypeError` with 500/1000ms backoff whenever `MODE !== 'development'` — and vitest runs with `MODE === 'test'`, so retries are ACTIVE here. A spec that overrides a boot response with a 503 leaves a pending retry that outlives the teardown quiet window and can fire mid-next-test. Prefer non-retryable 4xx statuses for error-shape specs; proper 5xx-retry semantics need a retry-disable seam in admin-x-framework — tracked as [PLA-242](https://linear.app/ghost/issue/PLA-242).
- **Signed-out boots share a file only with other signed-out boots.** The framework's session-expiry redirect arms once `/users/me/` has succeeded, and that state lives in the module for the whole spec file. A signed-in spec followed by a signed-out one in the same file triggers the redirect and takes the test page away; keep signed-in and signed-out specs in separate files (see `src/auth/`).
