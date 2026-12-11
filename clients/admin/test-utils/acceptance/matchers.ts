import { expect } from 'vitest';
import { server, type Locator } from 'vitest/browser';

import type { EditSettingsCapture, ResourceCapture } from './resources';
import type { EndpointCapture, SitePreviewCapture } from './worker';

type EditedSettings = NonNullable<EditSettingsCapture['lastRequest']>['settings'];

function editedSettingsEqual(
  actual: EditedSettings | undefined,
  expected: EditedSettings,
): boolean {
  return (
    actual?.length === expected.length &&
    expected.every((expectedSetting) =>
      actual.some(
        (setting) => setting.key === expectedSetting.key && setting.value === expectedSetting.value,
      ),
    )
  );
}

// Poll timing follows the configured expect.poll defaults (vitest.acceptance.config.ts).
const POLL_INTERVAL_MS = server.config.expect.poll?.interval ?? 50;
const POLL_TIMEOUT_MS = server.config.expect.poll?.timeout ?? 1000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function matchesExpected(expected: string | RegExp, actual: string | undefined): boolean {
  if (actual === undefined) {
    return false;
  }
  if (typeof expected === 'string') {
    return actual === expected;
  }
  // A /g or /y RegExp is stateful — .test() advances lastIndex, so repeated
  // polls alternate match/no-match (and break .not). Strip those flags.
  const stateless =
    expected.global || expected.sticky
      ? new RegExp(expected.source, expected.flags.replace(/[gy]/g, ''))
      : expected;
  return stateless.test(actual);
}

/** Polls the capture's `lastRequest` until `field` matches `expected` (`.not`-aware). */
async function pollCapturedRequestField(
  isNot: boolean,
  capture: ResourceCapture,
  field: 'filter' | 'search',
  expected: string | RegExp,
): Promise<{ pass: boolean; message: () => string }> {
  const deadline = Date.now() + POLL_TIMEOUT_MS;
  let actual = capture.lastRequest?.[field];
  let pass = matchesExpected(expected, actual);

  while (pass === isNot && Date.now() < deadline) {
    await sleep(POLL_INTERVAL_MS);
    actual = capture.lastRequest?.[field];
    pass = matchesExpected(expected, actual);
  }

  const seen =
    capture.lastRequest === undefined
      ? 'no request captured yet'
      : `the last request's ${field} was ${actual === undefined ? 'undefined' : JSON.stringify(actual)}`;

  return {
    pass,
    message: () =>
      `expected the capture ${isNot ? 'not ' : ''}to have sent ${field} ${
        typeof expected === 'string' ? JSON.stringify(expected) : String(expected)
      }, but ${seen}`,
  };
}

/** Polls until the settings mutation capture receives the exact edited settings payload. */
async function pollEditedSettings(
  isNot: boolean,
  capture: EditSettingsCapture,
  expected: EditedSettings,
): Promise<{ pass: boolean; message: () => string }> {
  const deadline = Date.now() + POLL_TIMEOUT_MS;
  let actual = capture.lastRequest?.settings;
  let pass = editedSettingsEqual(actual, expected);

  while (pass === isNot && Date.now() < deadline) {
    await sleep(POLL_INTERVAL_MS);
    actual = capture.lastRequest?.settings;
    pass = editedSettingsEqual(actual, expected);
  }

  const seen =
    actual === undefined
      ? 'no settings edit captured yet'
      : `the last edit was ${JSON.stringify(actual)}`;

  return {
    pass,
    message: () =>
      `expected the capture ${isNot ? 'not ' : ''}to have edited settings ${JSON.stringify(expected)}, but ${seen}`,
  };
}

/** The record submitted by the latest editor write; a page editor sends `pages`, a post editor `posts`. */
function savedRecord(capture: EndpointCapture): Record<string, unknown> {
  const body = capture.lastRequest?.body as
    | { posts?: Record<string, unknown>[]; pages?: Record<string, unknown>[] }
    | undefined;
  return body?.posts?.[0] ?? body?.pages?.[0] ?? {};
}

/** Polls until any captured preview request contains every expected parameter. */
async function pollSitePreview(
  isNot: boolean,
  capture: SitePreviewCapture,
  expected: Record<string, string>,
): Promise<{ pass: boolean; message: () => string }> {
  const matches = () =>
    capture.requests.some(({ preview }) => {
      const params = new URLSearchParams(preview);
      return Object.entries(expected).every(([key, value]) => params.get(key) === value);
    });
  const deadline = Date.now() + POLL_TIMEOUT_MS;
  let pass = matches();

  while (pass === isNot && Date.now() < deadline) {
    await sleep(POLL_INTERVAL_MS);
    pass = matches();
  }

  const seen =
    capture.requests.length === 0
      ? 'no preview request captured yet'
      : `captured parameters were ${capture.requests.map(({ preview }) => JSON.stringify(Object.fromEntries(new URLSearchParams(preview)))).join(', ')}`;

  return {
    pass,
    message: () =>
      `expected the capture ${isNot ? 'not ' : ''}to have requested preview parameters ${JSON.stringify(expected)}, but ${seen}`,
  };
}

expect.extend({
  /** `await expect(locator).toHaveCount(n)` — polls until the locator resolves to exactly `n` elements (`.not`-aware). */
  async toHaveCount(received: Locator, expected: number) {
    // `elements()`, never `all()`: `all()` wraps each match in its own locator,
    // and generating a unique selector per element costs ~15ms each, so a
    // 50-row table is ~1s per poll and a loaded CI runner runs the test out.
    const deadline = Date.now() + POLL_TIMEOUT_MS;
    let actual = received.elements().length;

    while ((actual === expected) === Boolean(this.isNot) && Date.now() < deadline) {
      await sleep(POLL_INTERVAL_MS);
      actual = received.elements().length;
    }

    return {
      pass: actual === expected,
      message: () =>
        `expected locator ${received.selector} ${this.isNot ? 'not ' : ''}to have ${expected} element(s), found ${actual}`,
    };
  },

  /** `await expect(api).toHaveSentFilter(x)` — polls until the latest request's decoded ?filter matches (string = exact, RegExp = partial). */
  async toHaveSentFilter(received: ResourceCapture, expected: string | RegExp) {
    return await pollCapturedRequestField(Boolean(this.isNot), received, 'filter', expected);
  },

  /** `await expect(api).toHaveSentSearch(x)` — polls until the latest request's decoded ?search matches (string = exact, RegExp = partial). */
  async toHaveSentSearch(received: ResourceCapture, expected: string | RegExp) {
    return await pollCapturedRequestField(Boolean(this.isNot), received, 'search', expected);
  },

  /** `await expect(api).toHaveEditedSettings(settings)` — polls until the latest PUT /settings/ payload matches exactly. */
  async toHaveEditedSettings(received: EditSettingsCapture, expected: EditedSettings) {
    return await pollEditedSettings(Boolean(this.isNot), received, expected);
  },

  /** `await expect(saveApi).toHaveSavedFields({slug: "x"})` — polls until the latest post write carries each field, deep-equal. */
  async toHaveSavedFields(received: EndpointCapture, expected: Record<string, unknown>) {
    const isNot = Boolean(this.isNot);
    const entries = Object.entries(expected);
    const matches = () => {
      const saved = savedRecord(received);
      return entries.every(([key, value]) => key in saved && this.equals(saved[key], value));
    };
    const deadline = Date.now() + POLL_TIMEOUT_MS;
    let pass = matches();

    while (pass === isNot && Date.now() < deadline) {
      await sleep(POLL_INTERVAL_MS);
      pass = matches();
    }

    const seen =
      received.requests.length === 0
        ? 'no post write captured yet'
        : `the latest of ${received.requests.length} write(s) sent ${JSON.stringify(
            Object.fromEntries(entries.map(([key]) => [key, savedRecord(received)[key]])),
          )}`;

    return {
      pass,
      message: () =>
        `expected the capture ${isNot ? 'not ' : ''}to have saved ${JSON.stringify(expected)}, but ${seen}`,
    };
  },

  /** `await expect(preview).toHaveRequestedPreview(params)` — matches a subset against any captured x-ghost-preview header. */
  async toHaveRequestedPreview(received: SitePreviewCapture, expected: Record<string, string>) {
    return await pollSitePreview(Boolean(this.isNot), received, expected);
  },
});

declare module 'vitest' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface Matchers<R extends void | Promise<void> = void | Promise<void>, T = unknown> {
    toHaveCount(expected: number): Promise<void>;
    toHaveSentFilter(expected: string | RegExp): Promise<void>;
    toHaveSentSearch(expected: string | RegExp): Promise<void>;
    toHaveEditedSettings(expected: EditedSettings): Promise<void>;
    toHaveSavedFields(expected: Record<string, unknown>): Promise<void>;
    toHaveRequestedPreview(expected: Record<string, string>): Promise<void>;
  }
}
