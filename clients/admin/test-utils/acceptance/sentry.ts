import * as Sentry from '@sentry/react';
import { configResponse, siteResponse } from '@tryghost/test-data';
import { type EndpointCapture, fakeEndpoint } from './worker';

const SENTRY_DSN = 'https://public@o0.ingest.sentry.io/1';
export const SENTRY_ENVELOPE_URL = 'https://o0.ingest.sentry.io/api/1/envelope/';

export interface SentryEnvelopeItem {
  type: string;
  payload: Record<string, unknown>;
}

/** Sentry envelopes are NDJSON: an envelope header, then a header and payload line per item. */
export function envelopeItems(ingest: EndpointCapture): SentryEnvelopeItem[] {
  return ingest.requests.flatMap(({ body }) => {
    const [, ...lines] = String(body).split('\n');
    const items: SentryEnvelopeItem[] = [];
    for (let index = 0; index + 1 < lines.length; index += 2) {
      const { type } = JSON.parse(lines[index]) as { type: string };
      items.push({ type, payload: JSON.parse(lines[index + 1]) as Record<string, unknown> });
    }
    return items;
  });
}

/** The events Sentry sent, in order. */
export function sentryEvents(ingest: EndpointCapture): Sentry.Event[] {
  return envelopeItems(ingest)
    .filter(({ type }) => type === 'event')
    .map(({ payload }) => payload as Sentry.Event);
}

/** Boot overrides that serve a DSN, so Admin initialises Sentry in the `testing` environment. */
export function sentryBoot() {
  const site = siteResponse();
  site.site.sentry_dsn = SENTRY_DSN;
  site.site.sentry_env = 'testing';
  const config = configResponse();
  config.config.version = '6.52.1';
  return { browseSite: { response: site }, browseConfig: { response: config } };
}

/** Fakes Sentry's ingest endpoint and returns what it receives. */
export function fakeSentryIngest(): EndpointCapture {
  return fakeEndpoint('POST', SENTRY_ENVELOPE_URL, {});
}

/** Flushes while the ingest fake is still registered, then unbinds the closed client and its scopes. */
export async function closeSentry(): Promise<void> {
  await Sentry.close();
  const hub = Sentry.getCurrentHub();
  hub.bindClient(undefined);
  hub.getScope().clear();
  hub.getIsolationScope().clear();
}
