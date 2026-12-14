import type { MockInstance } from 'vitest';

export type FetchMock = MockInstance<typeof fetch>;

/** Answers one request; `url` is the requested URL whatever form `fetch` was given it in. */
export type FetchHandler = (url: string, init: RequestInit | undefined) => Promise<Response>;

/** The URL a request is for, whether `fetch` was given a string, a URL or a Request. */
export function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') {
    return input;
  }
  return 'url' in input ? input.url : input.href;
}

/** Replaces `window.fetch` with a spy that answers every request with `handler`. */
export function mockFetch(handler: FetchHandler): FetchMock {
  return vi
    .spyOn(window, 'fetch')
    .mockImplementation((input, init) => handler(requestUrl(input), init));
}

/** A response with `body` as JSON. */
export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The JSON object a request sent as its body, from the `init` that `fetch` was called with. */
export function requestJson(init: RequestInit | undefined): Record<string, unknown> {
  const body = init?.body;
  if (typeof body !== 'string') {
    throw new Error('The request has no text body');
  }
  const parsed: unknown = JSON.parse(body);
  if (!isRecord(parsed)) {
    throw new Error('The request body is not a JSON object');
  }
  return parsed;
}
