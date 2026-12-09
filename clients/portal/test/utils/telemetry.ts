import { closeTelemetry, configureTelemetry } from '../../src/telemetry';

export const TELEMETRY_PATH = '/.ghost/telemetry/v1/logs';

type FetchCall = [input: RequestInfo | URL, init?: RequestInit | undefined];

export type SentStep = {
  url: string;
  resource: Record<string, unknown>;
  eventName: unknown;
  traceId: unknown;
  spanId: unknown;
  attributes: Record<string, unknown>;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const field = (value: unknown, key: string): unknown => (isRecord(value) ? value[key] : undefined);

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

function attributesOf(value: unknown): Record<string, unknown> {
  const attributes: Record<string, unknown> = {};
  for (const attribute of list(value)) {
    const key = field(attribute, 'key');
    const held = field(attribute, 'value');
    if (typeof key === 'string') {
      attributes[key] = field(held, 'stringValue') ?? Number(field(held, 'intValue'));
    }
  }
  return attributes;
}

const urlOf = (input: RequestInfo | URL): string =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;

function textOf(body: BodyInit | null | undefined): string {
  if (typeof body === 'string') {
    return body;
  }
  return ArrayBuffer.isView(body) ? new TextDecoder().decode(body) : '';
}

export function requestsTo(
  calls: FetchCall[],
  path: string,
): { url: string; body: string; headers: Headers }[] {
  return calls
    .map(([input, init]) => ({
      url: urlOf(input),
      body: textOf(init?.body),
      headers: new Headers(init?.headers),
    }))
    .filter(({ url }) => url.includes(path));
}

export function telemetryRequests(calls: FetchCall[]): { url: string; body: string }[] {
  return calls
    .map(([input, init]) => ({ url: urlOf(input), body: textOf(init?.body) }))
    .filter(({ url }) => url.includes('/telemetry/'));
}

export function sentSteps(calls: FetchCall[]): SentStep[] {
  return telemetryRequests(calls).flatMap(({ url, body }) => {
    const payload: unknown = JSON.parse(body);
    return list(field(payload, 'resourceLogs')).flatMap((resourceLogs) =>
      list(field(resourceLogs, 'scopeLogs')).flatMap((scopeLogs) =>
        list(field(scopeLogs, 'logRecords')).map((record) => ({
          url,
          resource: attributesOf(field(field(resourceLogs, 'resource'), 'attributes')),
          eventName: field(record, 'eventName'),
          traceId: field(record, 'traceId'),
          spanId: field(record, 'spanId'),
          attributes: attributesOf(field(record, 'attributes')),
        })),
      ),
    );
  });
}

export function stepNames(steps: SentStep[]): string[] {
  return steps.map(
    ({ attributes }) => `${attributes['portal.journey.name']}:${attributes['portal.journey.step']}`,
  );
}

export function pageBecomesHidden() {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  document.dispatchEvent(new Event('visibilitychange'));
}

export function withTelemetry({
  path = TELEMETRY_PATH,
  siteUrl = window.location.origin,
}: { path?: string; siteUrl?: string } = {}) {
  return configureTelemetry({ path, siteUrl, version: '9.9.9' });
}

export function withoutTelemetry() {
  return closeTelemetry();
}
