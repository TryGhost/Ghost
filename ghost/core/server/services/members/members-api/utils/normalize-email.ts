const { parseEmailAddress } = require('@tryghost/parse-email-address');

/**
 * Normalizes email addresses by trimming them and converting Unicode domains to ASCII (punycode)
 *
 * This prevents homograph attacks where Unicode characters are used to spoof domains.
 * Sending trims emails, so an email padded with spaces must find the member with the trimmed one.
 *
 * @returns The normalized email address, or null if the email can't be normalized
 */
export function normalizeEmail(email: string): string | null {
  const parsedEmail = parseEmailAddress(email.trim());
  if (!parsedEmail) {
    return null;
  }

  const { local, domain } = parsedEmail;
  return `${local}@${domain}`;
}
