import { z } from 'zod';

/**
 * Read once, by the Admin controller, which sends `X-Frame-Options: sameorigin`
 * with the Admin page when this is truthy. defaults.json sets it, so it is
 * present.
 */
export const adminFrameProtection = z.boolean().meta({
  description:
    'Whether Admin refuses to load in a frame on another site, with X-Frame-Options: sameorigin.',
});
