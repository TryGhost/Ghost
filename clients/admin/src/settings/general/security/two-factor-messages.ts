import { readTwoFactorError } from '@tryghost/admin-x-framework/api/two-factor';

/** What went wrong with a code, for showing beside it */
export function codeErrorMessage(error: unknown, kind: 'app' | 'backup' = 'app'): string {
  const { code, message, retryAfter } = readTwoFactorError(error);

  switch (code) {
    case 'INVALID_CODE':
      return kind === 'backup'
        ? 'That backup code didn’t work, or it has already been used.'
        : 'That code didn’t work. Try the newest code in your app.';
    case 'TWO_FACTOR_PAUSED': {
      const seconds = Math.max(1, retryAfter ?? 30);
      return `Too many wrong codes. Try again in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}.`;
    }
    case 'TWO_FACTOR_REQUIRED':
      return 'This site requires two-step verification, so it can’t be turned off.';
    case 'TOTP_ALREADY_ENABLED':
      return 'Two-step verification is already on.';
    default:
      return message || 'Something went wrong. Please try again.';
  }
}
