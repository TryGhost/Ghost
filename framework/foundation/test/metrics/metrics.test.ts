import metricsFactory from '@tryghost/metrics/factory.js';
import { describe, expect, it } from 'vitest';
import { createMetrics } from '../../src/metrics/index.ts';

// Evaluated after the imports above have run.
const builtOnImport = metricsFactory.getInstance();

describe('metrics', function () {
  it('builds no metrics instance on import', function () {
    expect(builtOnImport).toBeUndefined();
  });

  it('builds the instance from the options it is given', function () {
    const metadata = { siteId: 'site-1', domain: 'https://example.com/', version: '1.2.3' };
    const metrics = createMetrics({
      domain: 'https://example.com/',
      metrics: { transports: ['stdout'], metadata, sampleRate: 0.5, batch: true },
    });

    expect(metrics).toBeInstanceOf(metricsFactory.GhostMetrics);
    expect(metrics.domain).toBe('https://example.com/');
    expect(metrics.transports).toEqual(['stdout']);
    expect(Object.keys(metrics.shippers)).toEqual(['stdout']);
    expect(metrics.metadata).toEqual(metadata);
    expect(metrics.sampleRate).toBe(0.5);
    expect(metrics.batch).toEqual({ size: 100, maxWaitMs: 5000, maxBufferSize: 1000 });
  });

  it('builds a new instance on each call and registers none', function () {
    const first = createMetrics({});
    const second = createMetrics({ metrics: { metadata: { version: '2' } } });

    expect(second).not.toBe(first);
    expect(first.transports).toEqual([]);
    expect(second.metadata).toEqual({ version: '2' });
    // Registering an instance for direct `@tryghost/metrics` imports is the
    // application's choice, not Foundation's.
    expect(metricsFactory.getInstance()).toBeUndefined();
  });
});
