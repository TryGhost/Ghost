import { EMAIL_VERIFICATION_RECHECK_DELAY_MS } from '../constants';

/**
 * Holds automation emails only while the site awaits email verification. Plan limits on
 * members or emails do not hold them.
 */
export const getEmailHoldRecheckAt = async (
  isEmailVerificationRequired: () => Promise<boolean>,
): Promise<Date | null> =>
  (await isEmailVerificationRequired())
    ? new Date(Date.now() + EMAIL_VERIFICATION_RECHECK_DELAY_MS)
    : null;
