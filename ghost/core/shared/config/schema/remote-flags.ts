import { z } from 'zod';
import { knownKeys } from './primitives';

/**
 * Remote feature-flag overrides, polled from a manifest. defaults.json sets
 * every key, with `url` and `pollInterval` null, so the section is present and
 * off unless a deployment turns it on.
 *
 * Closed: the remote-flags service reads only the keys named here. An unknown
 * key is reported, then stripped.
 *
 * `url` stays a plain string and `pollInterval` any number, as 6.x accepts both
 * and the service itself warns and stays off on a bad URL, or falls back to its
 * default on an interval below its one-minute floor. Tightening either is its
 * own change.
 */
export const remoteFlags = knownKeys('remoteFlags', {
  enabled: z.boolean().meta({
    description: 'Whether Ghost polls for remote feature-flag overrides. Needs `url` too.',
  }),
  url: z
    .string()
    .nullable()
    .optional()
    .meta({
      description: 'The flag manifest to poll. Polling stays off when unset.',
      examples: ['https://assets.example.com/platform/flags.json'],
    }),
  pollInterval: z
    .number()
    .nullable()
    .optional()
    .meta({
      description:
        'Milliseconds between polls, at least 60000. Unset or below the floor uses the default of 5 minutes.',
      examples: [300000],
    }),
}).meta({
  description: 'Remote feature-flag overrides, for rolling labs flags out across many sites.',
});
