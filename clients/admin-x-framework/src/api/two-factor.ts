import { createMutation, createQuery } from '../utils/api/hooks';
import { APIError } from '../utils/errors';
import { usersDataType } from './current-user';

// Better Auth's two-step routes under `/auth/`, served while the server's
// `staffAuthenticatorApp` flag is on (see SiteAuth.methods.totp). They answer
// plain JSON, and errors as `{code, message}`, not Ghost's `{errors}`.

export interface TwoFactorStatusResponseType {
  enabled: boolean;
  /** Null while there's no app */
  backupCodesRemaining: number | null;
  /** The site requires two-step verification (`require_two_factor`) */
  required: boolean;
  /** This session was held back at sign-in until the user adds an app */
  setupRequired: boolean;
}

export interface TwoFactorSetupResponseType {
  /** The `otpauth://` URI for the QR code */
  totpURI: string;
  /** The base32 key, for typing in by hand */
  secret: string;
  backupCodes: string[];
}

export interface BackupCodesResponseType {
  backupCodes: string[];
}

/** A code from the app, or one of the backup codes where the action accepts them */
export interface TwoFactorCode {
  code: string;
}

const statusDataType = 'TwoFactorStatusResponseType';

// Each call is single-use on the server (a new secret, spent codes), so a retry would undo the first.
// A wrong code is a 401, which mustn't read as an expired session.
const singleUse = { retry: false, sessionExpiryRedirect: false } as const;

export const useTwoFactorStatus = createQuery<TwoFactorStatusResponseType>({
  dataType: statusDataType,
  path: '/auth/two-factor/status',
});

/** Starts adding an app; a new secret and backup codes, unconfirmed until verified */
export const useSetUpTwoFactor = createMutation<TwoFactorSetupResponseType, null>({
  method: 'POST',
  path: () => '/auth/two-factor/setup',
  ...singleUse,
});

/** Confirms the app with its first code, which turns two-step verification on */
export const useVerifyTwoFactorSetup = createMutation<{ status: boolean }, TwoFactorCode>({
  method: 'POST',
  path: () => '/auth/two-factor/setup/verify',
  body: ({ code }) => ({ code }),
  invalidateQueries: { dataType: [statusDataType, usersDataType] },
  ...singleUse,
});

/** New backup codes, after a code from the app or a backup code */
export const useRegenerateBackupCodes = createMutation<BackupCodesResponseType, TwoFactorCode>({
  method: 'POST',
  path: () => '/auth/two-factor/backup-codes',
  body: ({ code }) => ({ code }),
  invalidateQueries: { dataType: statusDataType },
  ...singleUse,
});

/** Turns the app off, after a code from it or a backup code */
export const useDisableTwoFactor = createMutation<{ status: boolean }, TwoFactorCode>({
  method: 'POST',
  path: () => '/auth/two-factor/disable',
  body: ({ code }) => ({ code }),
  invalidateQueries: { dataType: [statusDataType, usersDataType] },
  ...singleUse,
});

/** An Owner's or Administrator's reset of another user's app; signs them out */
export const useResetUserTwoFactor = createMutation<unknown, string>({
  method: 'DELETE',
  path: (userId) => `/users/${userId}/two_factor/`,
  invalidateQueries: { dataType: usersDataType },
});

/** Better Auth's error body: `{code, message}`, plus `retryAfter` seconds on `TWO_FACTOR_PAUSED` */
export interface TwoFactorErrorBody {
  code?: string;
  message?: string;
  retryAfter?: number;
}

/** Reads Better Auth's error body from a failed two-step request */
export function readTwoFactorError(error: unknown): TwoFactorErrorBody {
  if (!(error instanceof APIError) || !error.data || typeof error.data !== 'object') {
    return {};
  }
  const { code, message, retryAfter } = error.data as Record<string, unknown>;
  return {
    code: typeof code === 'string' ? code : undefined,
    message: typeof message === 'string' ? message : undefined,
    retryAfter: typeof retryAfter === 'number' ? retryAfter : undefined,
  };
}
