import { fileURLToPath } from 'node:url';

import { build, type Rolldown } from 'vite';
import { testWorkerCount } from '@internal/cfg-test-workers';
import { configDefaults, defineConfig } from 'vitest/config';
import type { BrowserCommand, BrowserCommandContext } from 'vitest/node';
import { playwright } from '@vitest/browser-playwright';
import type { PluginOption } from 'vite';
import react from '@vitejs/plugin-react';
import svgr from 'vite-plugin-svgr';
import tailwindcss from '@tailwindcss/vite';
// From source: the package isn't built yet when this config loads.
import { OVERLAY_FRAME_NAME } from '../../contracts/app-contracts/src/bridge/rules';

import { ShardSequencer } from './test-utils/acceptance/shard-sequencer';
import { sharedDefine, sharedResolve } from './vite.shared';

/**
 * Browser mode: real Chromium via Vitest Browser Mode against a fake Ghost
 * Admin API (test-utils/acceptance/). `*.acceptance.test.tsx` boots the whole
 * app; `*.component.test.tsx` mounts one component in the app's provider
 * stack. Unit tests stay in vite.config.ts (jsdom).
 */

/*
 * Each worker drives its own Chromium page, so workers stay ~97% busy right up
 * to the core count and then fall off a cliff (63% at 18 workers on an 18-core
 * box, and worse wall-clock than 8). Leave a core for the Vite server and cap
 * the top end; the floor keeps 2-core runners on their current two workers.
 */
const getWorkerCount = () => testWorkerCount({ memoryPerWorkerGB: 0.5, min: 2, max: 8 });

// MSW cannot see iframe navigations; these route them per page (test-utils/acceptance/frames.ts).
type BrowserPage = BrowserCommandContext['page'];
type FrameRouteHandler = Parameters<BrowserPage['route']>[1];
const frameFakes = new WeakMap<
  BrowserPage,
  Array<{ matcher: (url: URL) => boolean; handler: FrameRouteHandler }>
>();
const guardedPages = new WeakSet<BrowserPage>();

const isExternal = (url: URL) => url.hostname !== 'localhost' && url.hostname !== '127.0.0.1';

const guardFrameNavigations: BrowserCommand<[]> = async ({ page }) => {
  if (guardedPages.has(page)) {
    return;
  }
  guardedPages.add(page);
  // Registered first, so later fakes take precedence.
  await page.route(isExternal, (route) =>
    route.request().resourceType() === 'document'
      ? route.fulfill({ status: 418, contentType: 'text/plain', body: 'Unfaked frame' })
      : route.fallback(),
  );
};

const fakeFrameOrigin: BrowserCommand<[origin: string, html: string, delayMs?: number]> = async (
  { page },
  origin,
  html,
  delayMs = 0,
) => {
  const fakedOrigin = new URL(origin).origin;
  const matcher = (url: URL) => url.origin === fakedOrigin;
  const handler: FrameRouteHandler = async (route) => {
    const request = route.request();
    if (request.resourceType() !== 'document' || !request.frame().parentFrame()) {
      await route.fallback();
      return;
    }
    if (delayMs > 0) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, delayMs);
      });
    }
    await heldFrameLoads.get(page)?.get(fakedOrigin)?.held;
    try {
      await route.fulfill({ contentType: 'text/html', body: html });
    } catch {
      // The frame gave up waiting and was removed, or the spec ended: nothing to answer.
    }
  };
  await page.route(matcher, handler);
  frameFakes.set(page, [...(frameFakes.get(page) ?? []), { matcher, handler }]);
};

// The pages `fakeFrameOrigin` holds back until the spec releases them, by origin
type FrameLoadHold = { held: Promise<void>; release: () => void };
const heldFrameLoads = new WeakMap<BrowserPage, Map<string, FrameLoadHold>>();

const holdFrameLoads: BrowserCommand<[origin: string]> = ({ page }, origin) => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const holds = heldFrameLoads.get(page) ?? new Map<string, FrameLoadHold>();
  holds.set(new URL(origin).origin, { held, release });
  heldFrameLoads.set(page, holds);
};

const releaseFrameLoads: BrowserCommand<[origin: string]> = ({ page }, origin) => {
  const heldOrigin = new URL(origin).origin;
  heldFrameLoads.get(page)?.get(heldOrigin)?.release();
  heldFrameLoads.get(page)?.delete(heldOrigin);
};

const failFrameOrigin: BrowserCommand<[origin: string]> = async ({ page }, origin) => {
  const failedOrigin = new URL(origin).origin;
  const matcher = (url: URL) => url.origin === failedOrigin;
  const handler: FrameRouteHandler = (route) => route.abort('connectionrefused');
  await page.route(matcher, handler);
  frameFakes.set(page, [...(frameFakes.get(page) ?? []), { matcher, handler }]);
};

const fakeFrameFile: BrowserCommand<[url: string, body: string, contentType: string]> = async (
  { page },
  url,
  body,
  contentType,
) => {
  const fakedUrl = new URL(url).href;
  const matcher = (candidate: URL) => candidate.href === fakedUrl;
  const handler: FrameRouteHandler = (route) => route.fulfill({ contentType, body });
  await page.route(matcher, handler);
  frameFakes.set(page, [...(frameFakes.get(page) ?? []), { matcher, handler }]);
};

// Returns the code of a build's entry chunk, which is what a frame loads.
function entryChunkCode(result: Awaited<ReturnType<typeof build>>, what: string): string {
  const outputs = (Array.isArray(result) ? result : [result]) as Rolldown.RolldownOutput[];
  const chunk = outputs
    .flatMap(({ output }) => output)
    .find((file): file is Rolldown.OutputChunk => file.type === 'chunk' && file.isEntry);
  if (!chunk) {
    throw new Error(`${what} produced no script`);
  }
  return chunk.code;
}

// Runs each build once for the whole run, by key. If a build fails, the next spec that asks builds
// it again, rather than every later spec failing.
const builds = new Map<string, Promise<string>>();

function buildOnce(key: string, run: () => Promise<string>): Promise<string> {
  let built = builds.get(key);
  if (!built) {
    built = run();
    built.catch(() => builds.delete(key));
    builds.set(key, built);
  }
  return built;
}

// Bundles a script that a faked frame runs into one module with its imports, because the frame is
// on another origin and can't load anything from the test server.
async function buildFrameScript(entry: string): Promise<string> {
  const root = fileURLToPath(new URL('.', import.meta.url));
  const result = await build({
    configFile: false,
    root,
    logLevel: 'silent',
    publicDir: false,
    resolve: sharedResolve,
    build: {
      write: false,
      minify: false,
      copyPublicDir: false,
      lib: { entry, formats: ['es'], fileName: 'frame' },
    },
  });
  return entryChunkCode(result, `Bundling ${entry} for a frame`);
}

const bundleFrameScript: BrowserCommand<[entry: string]> = (_context, entry) =>
  buildOnce(`frame:${entry}`, () => buildFrameScript(entry));

// The app SDK's browser bundle, built with the SDK's own build config, as `pnpm build` writes it to
// packages/app-sdk/dist/app-sdk.js. It's built here rather than read from there, so the specs run
// the SDK as it is in the checkout, whether or not it has been built. Workspace packages resolve to
// their source, as everywhere in these specs, so app-contracts doesn't need to be built either.
const APP_SDK_ROOT = fileURLToPath(new URL('../../packages/app-sdk/', import.meta.url));

async function buildAppSdk(): Promise<string> {
  const result = await build({
    configFile: `${APP_SDK_ROOT}vite.config.ts`,
    root: APP_SDK_ROOT,
    logLevel: 'silent',
    resolve: { conditions: sharedResolve.conditions },
    build: { write: false, sourcemap: false },
  });
  return entryChunkCode(result, 'Building the app SDK');
}

const bundleAppSdk: BrowserCommand<[]> = () => buildOnce('app-sdk', buildAppSdk);

// How long `callInFrame` waits for Playwright to see a frame the page already shows. A frame on
// another origin runs in its own process, and Playwright attaches to it asynchronously. On a busy
// machine, that can happen after the page has already received messages from the frame.
const FRAME_ATTACH_TIMEOUT_MS = 5000;

// Returns the newest frame on `origin`, waiting for Playwright to attach to it if it hasn't yet.
async function newestFrameOn(page: BrowserPage, origin: string, purpose: string) {
  const newestOnOrigin = () =>
    page
      .frames()
      .filter(
        (candidate) =>
          candidate.name() !== OVERLAY_FRAME_NAME &&
          URL.canParse(candidate.url()) &&
          new URL(candidate.url()).origin === origin,
      )
      .at(-1);
  const deadline = Date.now() + FRAME_ATTACH_TIMEOUT_MS;
  let frame = newestOnOrigin();
  while (!frame && Date.now() < deadline) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 50);
    });
    frame = newestOnOrigin();
  }
  if (!frame) {
    throw new Error(`No frame on ${origin} to ${purpose}`);
  }
  return frame;
}

// Calls a hook that the script in a faked frame exposes on `window.__app`, in the newest frame on
// `origin`. The frame is on another origin, so the spec can't reach into it directly.
const callInFrame: BrowserCommand<[origin: string, hook: string, args: unknown[]]> = async (
  { page },
  origin,
  hook,
  args,
) => {
  const frame = await newestFrameOn(page, origin, `call ${hook} in`);
  return frame.evaluate(
    ([name, rest]) => {
      const hooks = (globalThis as { __app?: Record<string, (...a: unknown[]) => unknown> }).__app;
      if (!hooks?.[name]) {
        throw new Error(`The frame has no ${name} hook`);
      }
      return hooks[name](...rest);
    },
    [hook, args] as const,
  );
};

// Reloads the document in the newest frame on `origin`, as the page itself would, without changing
// the frame element. The reload is scheduled, so the call returns before the document unloads. The
// script is a string because it runs in the frame, where this file's types don't exist.
const reloadFrame: BrowserCommand<[origin: string]> = async ({ page }, origin) => {
  const frame = await newestFrameOn(page, origin, 'reload');
  await frame.evaluate('setTimeout(() => location.reload(), 0)');
};

// Posts a form from the document in the newest frame on `origin` to `action`, as the page's own
// form would. The response loads as a new document in the same frame. Scheduled and passed as a
// string, like `reloadFrame`.
const postFrameForm: BrowserCommand<[origin: string, action: string]> = async (
  { page },
  origin,
  action,
) => {
  const frame = await newestFrameOn(page, origin, 'post a form in');
  await frame.evaluate(
    `setTimeout(() => {
      const form = document.createElement('form');
      form.method = 'post';
      form.action = ${JSON.stringify(action)};
      document.body.append(form);
      form.submit();
    }, 0)`,
  );
};

// The tabs opened to the origins `watchNewTabs` watches, by the addresses they opened at. Routed on
// the context, as each tab is a page of its own.
type BrowserTab = BrowserCommandContext['page'];
const newTabs = new WeakMap<
  BrowserCommandContext['context'],
  {
    matchers: Array<(url: URL) => boolean>;
    onTab: (tab: BrowserTab) => void;
    urls: string[];
  }
>();

const watchNewTabs: BrowserCommand<[origin: string, html?: string]> = async (
  { context, page },
  origin,
  html = '<!doctype html>',
) => {
  const watchedOrigin = new URL(origin).origin;
  const matcher = (url: URL) => url.origin === watchedOrigin;
  let watched = newTabs.get(context);
  if (!watched) {
    const urls: string[] = [];
    const matchers: Array<(url: URL) => boolean> = [];
    // Each tab closes once it's at a watched address
    const onTab = (tab: BrowserTab) => {
      void tab
        .waitForURL((url) => matchers.some((matches) => matches(url)))
        .then(() => tab.close())
        .catch(() => {});
    };
    context.on('page', onTab);
    watched = { matchers, onTab, urls };
    newTabs.set(context, watched);
  }
  const { urls } = watched;
  watched.matchers.push(matcher);
  await context.route(matcher, async (route) => {
    const request = route.request();
    // A new tab's first request comes before its frame
    let inPage = false;
    try {
      inPage = request.frame().page() === page;
    } catch {
      // A new tab
    }
    if (inPage || !request.isNavigationRequest()) {
      await route.fallback();
      return;
    }
    urls.push(request.url());
    // A form the page submits gets an empty page, so it submits once
    const body = request.method() === 'GET' ? html : '<!doctype html>';
    await route.fulfill({ contentType: 'text/html', body }).catch(() => {});
  });
};

const openedTabs: BrowserCommand<[]> = ({ context }) => newTabs.get(context)?.urls ?? [];

const tabCount: BrowserCommand<[]> = ({ context }) => context.pages().length;

// What the page and its frames log, the browser's own messages and uncaught errors included, from
// when `watchConsole` is called until the spec ends
const consoles = new WeakMap<BrowserPage, { messages: string[]; stop: () => void }>();

const watchConsole: BrowserCommand<[]> = ({ page }) => {
  if (consoles.has(page)) {
    return;
  }
  const messages: string[] = [];
  const onConsole = (message: { text: () => string }) => {
    messages.push(message.text());
  };
  const onError = (error: Error) => {
    messages.push(error.message);
  };
  page.on('console', onConsole);
  page.on('pageerror', onError);
  consoles.set(page, {
    messages,
    stop: () => {
      page.off('console', onConsole);
      page.off('pageerror', onError);
    },
  });
};

const consoleMessages: BrowserCommand<[]> = ({ page }) => consoles.get(page)?.messages ?? [];

const resetFakeFrameOrigins: BrowserCommand<[]> = async ({ page, context }) => {
  for (const { release } of heldFrameLoads.get(page)?.values() ?? []) {
    release();
  }
  heldFrameLoads.delete(page);
  consoles.get(page)?.stop();
  consoles.delete(page);
  const fakes = frameFakes.get(page) ?? [];
  frameFakes.delete(page);
  const watched = newTabs.get(context);
  newTabs.delete(context);
  if (watched) {
    context.off('page', watched.onTab);
  }
  const tabMatchers = watched?.matchers ?? [];
  await Promise.all([
    ...fakes.map(({ matcher, handler }) => page.unroute(matcher, handler)),
    ...tabMatchers.map((matcher) => context.unroute(matcher)),
  ]);
};

// Module requests fail as a dropped connection would, or are held back as a slow one would
// (test-utils/acceptance/module-loads.ts). These are the routes that do either, so they can be
// removed after each spec.
// Routed on the context: the page's routes never see what MSW's service worker fetches.
type BrowserContext = BrowserCommandContext['context'];
const routedModules = new WeakMap<BrowserContext, Array<(url: URL) => boolean>>();

const failModuleLoads: BrowserCommand<[pathEnd: string]> = async ({ context }, pathEnd) => {
  const matcher = (url: URL) => url.pathname.endsWith(pathEnd);
  await context.route(matcher, (route) => route.abort('connectionreset'));
  routedModules.set(context, [...(routedModules.get(context) ?? []), matcher]);
};

// The release function for each module `holdModuleLoads` holds back, by the end of its path.
const heldModules = new WeakMap<BrowserContext, Map<string, () => void>>();

const holdModuleLoads: BrowserCommand<[pathEnd: string]> = async ({ context }, pathEnd) => {
  let release!: () => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const held = heldModules.get(context) ?? new Map<string, () => void>();
  held.set(pathEnd, release);
  heldModules.set(context, held);
  const matcher = (url: URL) => url.pathname.endsWith(pathEnd);
  await context.route(matcher, async (route) => {
    await released;
    // The spec may have ended in the meantime, and the request with it.
    await route.fallback().catch(() => {});
  });
  routedModules.set(context, [...(routedModules.get(context) ?? []), matcher]);
};

const releaseModuleLoads: BrowserCommand<[pathEnd: string]> = ({ context }, pathEnd) => {
  heldModules.get(context)?.get(pathEnd)?.();
};

const resetModuleRoutes: BrowserCommand<[]> = async ({ context }) => {
  for (const release of heldModules.get(context)?.values() ?? []) {
    release();
  }
  heldModules.delete(context);
  const matchers = routedModules.get(context) ?? [];
  routedModules.delete(context);
  await Promise.all(matchers.map((matcher) => context.unroute(matcher)));
};

// Specs that need cross-site frames in their own process, as desktop Chrome runs them. Playwright's
// Chromium does that only with `--site-per-process`.
const OUT_OF_PROCESS_FRAME_SPECS = [
  // In one process, Admin's document still hears the pointer over an app's frame.
  'src/apps/app-page-frame.acceptance.test.tsx',
];

// Web Share is off in Playwright's Chromium, so without it `navigator.canShare` doesn't exist to
// report whether an app's frame may share.
const CHROMIUM_ARGS = ['--enable-blink-features=WebShare'];

const BROWSERS = ['chromium', 'firefox', 'webkit'] as const;
type BrowserName = (typeof BROWSERS)[number];

// Chromium by default. Behaviour that differs between engines, such as how frames are isolated,
// can be checked with ACCEPTANCE_BROWSERS=chromium,firefox,webkit.
function acceptanceBrowsers(value: string | undefined): BrowserName[] {
  const names = (value ?? '')
    .split(',')
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean);
  const unknown = names.filter((name) => !(BROWSERS as readonly string[]).includes(name));
  if (unknown.length) {
    throw new Error(
      `ACCEPTANCE_BROWSERS: unknown browser ${unknown.join(', ')}; use ${BROWSERS.join(', ')}`,
    );
  }
  return (names.length ? [...new Set(names)] : ['chromium']) as BrowserName[];
}

export default defineConfig({
  plugins: [tailwindcss() as PluginOption, svgr(), react()],
  server: {
    // Vitest owns console reporting; Vite forwarding bypasses silent below.
    forwardConsole: false,
  },
  // Serves the MSW service worker script; scoped to the test config so it
  // never ends up in the production build's public assets.
  publicDir: './test-utils/acceptance/public',
  define: sharedDefine,
  // Run on React's production build, the one Admin ships: the development
  // build and StrictMode's double renders cost the suite more than a tenth of
  // its time. App and workspace sources keep their NODE_ENV; only pre-bundled
  // dependencies switch, so JSX must not target the dev runtime either.
  oxc: { jsx: { development: false } },
  optimizeDeps: {
    // Scan every app module so deps behind lazy routes are pre-bundled up
    // front — mid-run discovery reloads the test page and flakes the
    // suite. Test files and screen helpers import test-lane modules the
    // browser bundler can't process; vitest serves those itself.
    entries: ['src/**/*.{ts,tsx}', '!src/**/*.test.*', '!src/**/*.screen.ts'],
    // The harness's MSW (and its graphql dependency) would otherwise load as
    // ~150 separate modules in every spec file's fresh iframe.
    include: ['msw', 'msw/browser'],
    rolldownOptions: {
      transform: { define: { 'process.env.NODE_ENV': JSON.stringify('production') } },
    },
  },
  resolve: sharedResolve,
  test: {
    name: 'acceptance',
    // Print totals and failures, without per-test output that CI expands into
    // separate lines. Use --silent=false --reporter=verbose to debug.
    silent: 'passed-only',
    reporters: process.env.GITHUB_ACTIONS
      ? ['minimal', 'github-actions', 'json']
      : ['minimal', 'json'],
    // Keep per-test timings and failure details without expanding the CI log.
    outputFile: { json: './test-results/acceptance.json' },
    include: ['src/**/*.acceptance.test.tsx', 'src/**/*.component.test.tsx'],
    maxWorkers: getWorkerCount(),
    // CI's shards split by recorded duration: see test-utils/acceptance/README.md.
    sequence: { sequencer: ShardSequencer },
    setupFiles: ['./test-utils/acceptance/react-production.ts', './test-utils/acceptance/setup.ts'],
    // Most journeys finish well under a second, but a few that wait out a
    // product-side hold reach ~6s; this leaves those headroom on slower CI.
    testTimeout: 15_000,
    expect: {
      // Full-app renders are slower than unit renders; the harness's
      // toHaveCount matcher derives its polling from this too.
      poll: { timeout: 5000 },
    },
    browser: {
      enabled: true,
      headless: true,
      // Preserve the suite's partial text locators across the Vitest 5 default change.
      locators: { exact: false },
      provider: playwright({ launchOptions: { args: CHROMIUM_ARGS } }),
      commands: {
        bundleAppSdk,
        bundleFrameScript,
        callInFrame,
        consoleMessages,
        failFrameOrigin,
        failModuleLoads,
        fakeFrameFile,
        fakeFrameOrigin,
        guardFrameNavigations,
        holdFrameLoads,
        holdModuleLoads,
        openedTabs,
        postFrameForm,
        releaseFrameLoads,
        releaseModuleLoads,
        reloadFrame,
        resetModuleRoutes,
        resetFakeFrameOrigins,
        tabCount,
        watchConsole,
        watchNewTabs,
      },
      instances: [
        ...acceptanceBrowsers(process.env.ACCEPTANCE_BROWSERS).map((browser) => ({
          browser,
          exclude: [...configDefaults.exclude, ...OUT_OF_PROCESS_FRAME_SPECS],
          // CHROMIUM_ARGS are Chromium's own
          ...(browser === 'chromium' ? {} : { provider: playwright() }),
        })),
        {
          browser: 'chromium',
          name: 'acceptance (chromium, frames out of process)',
          include: OUT_OF_PROCESS_FRAME_SPECS,
          provider: playwright({
            launchOptions: { args: [...CHROMIUM_ARGS, '--site-per-process'] },
          }),
        },
      ],
      // Failure screenshots land in .vitest/attachments/failure-screenshots/ (gitignored).
      screenshotFailures: true,
      // Match the e2e suite's desktop viewport — the admin chrome
      // collapses into mobile menus at the vitest default (414px).
      viewport: { width: 1280, height: 800 },
    },
  },
});
