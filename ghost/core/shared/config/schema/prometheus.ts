import { z } from 'zod';
import { knownKeys } from './primitives';

/**
 * Prometheus metrics. Ghost's default config sets none of it, so every key is
 * optional, and without `enabled` boot builds no client.
 *
 * Closed: bootstrap's Prometheus provider reads `enabled` and hands
 * `pushgateway` to `@tryghost/prometheus-metrics`, which reads only the keys
 * named here.
 */
export const prometheus = knownKeys('prometheus', {
  enabled: z.boolean().optional().meta({
    description: 'Whether Ghost builds a Prometheus client and collects metrics.',
  }),
  pushgateway: knownKeys('prometheus:pushgateway', {
    enabled: z.boolean().optional().meta({
      description: 'Whether the client pushes its metrics to a push gateway. Off unless set.',
    }),
    url: z
      .string()
      .optional()
      .meta({
        description: 'The push gateway. Defaults to http://localhost:9091.',
        examples: ['http://localhost:9091'],
      }),
    // A quoted number, such as "1000" or "1e3", stays a string, as the loader
    // left it; the provider hands the client the number setInterval read.
    interval: z
      .union([
        z.number(),
        z.string().refine((value) => value.trim() !== '' && Number.isFinite(Number(value)), {
          message: 'Expected a number',
        }),
      ])
      .optional()
      .meta({
        description: 'Milliseconds between pushes. Defaults to 15000.',
        examples: [15000],
      }),
    jobName: z.string().optional().meta({
      description: 'The job name metrics are pushed under. Defaults to ghost.',
    }),
  })
    .optional()
    .meta({ description: 'Where and how often the client pushes its metrics.' }),
})
  .optional()
  .meta({ description: 'Prometheus metrics for the server and its database.' });

export type PrometheusConfig = z.infer<typeof prometheus>;
