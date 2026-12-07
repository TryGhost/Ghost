import {
  debugIntegration,
  replayIntegration,
  type Breadcrumb,
  type BrowserOptions,
  type Event,
} from '@sentry/react';
import { loadedKoenigVersion } from '@/settings/components/koenig-loader';
import { COUNTED_TAG } from './counted';

export type Integration = Extract<NonNullable<BrowserOptions['integrations']>, unknown[]>[number];

const FILTERED_URL_REGEX = /\/e\.ghost\.org|plausible\.io/;

const LEXICAL_ERROR_REGEX = /Minified Lexical error #\d+/;

export const AUTOMATIONS_MASK_ATTRIBUTE = 'data-sentry-automations-mask';

/**
 * `Dedupe` drops an event identical to the one before it by message alone. Counted
 * events pass untouched, and the event they would be compared with stays the last other one.
 */
export function countingDedupe(dedupe: Integration): Integration {
  return {
    ...dedupe,
    name: dedupe.name,
    setupOnce: () => undefined,
    processEvent: (event, hint, client) => {
      if (event.tags?.[COUNTED_TAG] === true || !dedupe.processEvent) {
        return event;
      }
      return dedupe.processEvent(event, hint, client);
    },
  };
}

export interface SentryConfigInput {
  dsn: string;
  environment: string | undefined;
  version: string;
  transport?: BrowserOptions['transport'];
}

export function getSentryConfig({
  dsn,
  environment,
  version,
  transport,
}: SentryConfigInput): BrowserOptions {
  const extraIntegrations: Integration[] = [];
  const config: BrowserOptions = {
    dsn,
    transport,
    environment,
    release: `ghost@${version}`,
    beforeSend,
    beforeBreadcrumb,
    ignoreErrors: [
      // Browser autoplay policies
      /The play\(\) request was interrupted.*/,
      /The request is not allowed by the user agent or the platform in the current context/,

      // Network errors that we don't control, anchored so chunk-load failures
      // ("Failed to fetch dynamically imported module: …") still report
      /Server was unreachable/,
      /^NetworkError when attempting to fetch resource\.$/,
      /^Failed to fetch$/,
      /^Load failed$/,
      // Firefox's message ends with a space; Sentry prefixes Safari's stackless
      // DOMException with its name
      /^(AbortError: )?The operation was aborted\. ?$/,

      // React Router leaves a skipped view transition's promises unhandled; the
      // navigation still lands. Chromium, WebKit and Firefox messages in turn
      /^(AbortError: |InvalidStateError: )?Transition was (skipped|aborted because of invalid state)(\. [A-Za-z ]+)?$/,
      /^(Skipping view transition because (skipTransition\(\) was called|viewport size changed)|View transition was skipped because document visibility state is hidden)\.$/,
      /^Skipped ViewTransition due to (skipTransition\(\) call|document being hidden)$/,

      // Harmless loop warnings, mostly from extensions and embedded content
      /^ResizeObserver loop completed with undelivered notifications/,
      /^ResizeObserver loop limit exceeded/,
    ],
    integrations: (defaultIntegrations) => [
      // Tests send identical events back to back
      ...defaultIntegrations
        .filter((integration) => !(environment === 'testing' && integration.name === 'Dedupe'))
        .map((integration) =>
          integration.name === 'Dedupe' ? countingDedupe(integration) : integration,
        ),
      ...extraIntegrations,
    ],
  };

  if (environment !== 'testing') {
    config.replaysOnErrorSampleRate = 0.5;
    extraIntegrations.push(
      replayIntegration({
        mask: ['.koenig-lexical', `[${AUTOMATIONS_MASK_ATTRIBUTE}]`],
        unmask: [
          `body:not([${AUTOMATIONS_MASK_ATTRIBUTE}]) [role="menu"]`,
          `body:not([${AUTOMATIONS_MASK_ATTRIBUTE}]) [data-testid="settings-panel"]`,
        ],
        maskAllText: false,
        maskAllInputs: true,
        blockAllMedia: true,
      }),
    );
  }

  if (environment === 'development') {
    extraIntegrations.push(debugIntegration());
  }

  return config;
}

/** Presence polls every few seconds; their answered requests would push the rest out of the buffer. */
const PRESENCE_URL_REGEX = /\/ghost\/api\/admin\/presence\//;

export function beforeBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb | null {
  // Fetch and XHR breadcrumbs are typed `http`; their category is `fetch` or `xhr`
  if (breadcrumb.type !== 'http') {
    return breadcrumb;
  }
  const url: unknown = breadcrumb.data?.url;
  if (typeof url !== 'string') {
    return breadcrumb;
  }
  if (FILTERED_URL_REGEX.test(url)) {
    return null;
  }
  const status: unknown = breadcrumb.data?.status_code;
  if (PRESENCE_URL_REGEX.test(url) && typeof status === 'number' && status >= 200 && status < 300) {
    return null;
  }
  return breadcrumb;
}

export function beforeSend(event: Event): Event | null {
  try {
    event.contexts = event.contexts || {};
    event.tags = event.tags || {};
    event.tags.shown_to_user = event.tags.shown_to_user || false;
    event.tags.grammarly = !!document.querySelector('[data-gr-ext-installed]');

    // The publish flow reports only the failures it did not expect
    if (event.tags.shown_to_user === true && event.tags.source !== 'publish-flow') {
      return null;
    }

    if (event.request?.url && FILTERED_URL_REGEX.test(event.request.url)) {
      return null;
    }

    // Model ids split otherwise identical errors into separate issues
    const firstException = event.exception?.values?.[0];
    if (firstException?.value) {
      firstException.value = firstException.value.replace(/<(post|page):[a-f0-9]+>/, '<$1:ID>');
    }

    // Lexical often throws from its own DOM listeners, which only the global handlers catch
    if (event.tags.lexical === undefined && LEXICAL_ERROR_REGEX.test(firstException?.value ?? '')) {
      event.tags.lexical = true;
      const version = loadedKoenigVersion();
      if (version) {
        event.contexts.koenig = { version };
      }
    }

    return event;
  } catch {
    // A partial event is more useful than a dropped one
    return event;
  }
}
