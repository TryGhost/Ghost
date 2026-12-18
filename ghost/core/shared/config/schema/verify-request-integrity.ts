import { z } from 'zod';

/**
 * Read once, by the members middleware that checks the integrity token Portal
 * sends with a sign-in or sign-up request. defaults.json sets it, so it is
 * present.
 *
 * The reader tests truthiness, so the string `"false"` that
 * `--verifyRequestIntegrity=false` gives has always left rejection on. It fails
 * here and keeps that raw value outside strict environments, which preserves
 * that; `z.stringbool()` would have turned rejection off.
 */
export const verifyRequestIntegrity = z.boolean().meta({
  description:
    'Whether a members sign-in or sign-up request without a valid integrity token is rejected. When off, it is only logged.',
});
