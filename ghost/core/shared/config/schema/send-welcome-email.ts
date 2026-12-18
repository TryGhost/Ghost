import { z } from 'zod';

/**
 * Read once, by staff setup, which emails the new owner when this is truthy.
 * defaults.json sets it, so it is present.
 */
export const sendWelcomeEmail = z.boolean().meta({
  description: 'Whether Ghost emails the owner a welcome message when the site is set up.',
});
