import { describe, expect, it } from 'vitest';
import { ghostPicker, telemetryProxy } from './vite-front-door';

describe('ghostPicker', () => {
  it('takes turns without an X-Ghost-Target header', () => {
    const pick = ghostPicker();
    expect([pick(), pick(), pick()]).toEqual([1, 2, 1]);
  });

  it('sends a request to the Ghost its header names, without moving the turn on', () => {
    const pick = ghostPicker();
    expect([pick(), pick('2'), pick('2'), pick('1'), pick()]).toEqual([1, 2, 2, 1, 2]);
  });

  it('accepts no other header value', () => {
    const pick = ghostPicker();
    for (const target of ['3', '', 'ghost-1', ['1', '2']]) {
      expect(pick(target)).toBeUndefined();
    }
  });
});

describe('telemetryProxy', () => {
  // Where Vite's proxy sends a URL: to the first entry whose pattern matches it
  const sent = (url: string, target?: string) => {
    const options = Object.entries(telemetryProxy(target)).find(([pattern]) =>
      new RegExp(pattern).test(url),
    )?.[1];
    return options && { ...options, url: options.rewrite?.(url) };
  };

  it('sends telemetry to the target without the prefix, under a subdirectory too', () => {
    for (const url of ['/.ghost/telemetry/v1/logs', '/blog/.ghost/telemetry/v1/logs']) {
      expect(sent(url, '127.0.0.1:4318')).toMatchObject({
        target: 'http://127.0.0.1:4318',
        url: '/v1/logs',
      });
    }
    expect(sent('/.ghost/telemetry/v1/logs?a=/.ghost/telemetry/', '127.0.0.1:4318')?.url).toBe(
      '/v1/logs?a=/.ghost/telemetry/',
    );
  });

  it('names the site itself, replacing a header of that name from the browser', () => {
    expect(sent('/.ghost/telemetry/v1/logs', '127.0.0.1:4318')?.headers).toEqual({
      'x-ghost-site-id': 'ghost-dev',
    });
  });

  it('leaves every other path alone', () => {
    for (const url of ['/', '/.ghost/analytics/api/v1/page_hit', '/?next=/.ghost/telemetry/']) {
      expect(sent(url, '127.0.0.1:4318')).toBeUndefined();
    }
  });

  it('routes nothing without a target', () => {
    expect(telemetryProxy()).toEqual({});
    expect(telemetryProxy('')).toEqual({});
  });
});
