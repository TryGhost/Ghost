import { z } from 'zod';

/**
 * An installed app as the marketplace reads it: which app, and whether it's suspended. Only the
 * app filling the marketplace slot can read these, and nothing else about the installation.
 */
export const record = z.strictObject({
  app_id: z.string(),
  status: z.enum(['active', 'suspended']),
});

/** Every installed app at once, oldest first, so there's no pagination. */
export const responses = {
  browse: z.strictObject({ installations: z.array(record) }),
};

export type MarketplaceInstallationRecord = z.output<typeof record>;
