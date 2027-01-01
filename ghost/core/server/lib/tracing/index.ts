import logging from '@tryghost/logging';
import ghostMetrics from '@tryghost/metrics';
import { createMeter } from './create-meter';
import { createTracer } from './create-tracer';

/**
 * The one tracer every Ghost service records its spans with, so that every span ships the same
 * way. Spans ship through `@tryghost/metrics`, which a host can configure to send them to
 * Elasticsearch. Without that configuration `@tryghost/metrics` has no transport, so spans
 * are never sent anywhere.
 */
export const tracer = createTracer({ transport: ghostMetrics, logging });

/** The meter Ghost's services count with, shipped the same way as the tracer's spans. */
export const meter = createMeter({ transport: ghostMetrics, logging });
