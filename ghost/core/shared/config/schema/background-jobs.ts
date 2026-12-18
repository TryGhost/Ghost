import { z } from 'zod';

/**
 * Switches for background work a deployment may run elsewhere. defaults.json
 * sets both keys, so each is present.
 *
 * Closed: each key has one reader, which reads only that key.
 */
export const backgroundJobs = z
  .object({
    emailAnalytics: z.boolean().meta({
      description:
        'Whether this process schedules the email analytics jobs. They also need emailAnalytics:enabled.',
    }),
    clickTrackingLastSeenAtUpdater: z.boolean().meta({
      description: "Whether a member's link click updates their last seen time.",
    }),
  })
  .meta({ description: 'Background work this Ghost process runs.' });
