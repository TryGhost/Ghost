import type { StaffAuthClient } from '@tryghost/admin-x-framework/api/better-auth';
import type {
  AuthClient,
  AuthError,
  AuthErrorCode,
  AuthResult,
  SignInData,
  TwoFactorMethod,
  TwoFactorSetup,
} from './auth-client';

/**
 * The screens' contract over Better Auth's native routes. Sign in, the email
 * code, authenticator apps and sign out are native; reset, invitations, setup
 * and the reset-token email stay with the Ghost client.
 *
 * Better Auth's client loads on first use, so a site on the Ghost client never
 * downloads it.
 */

type BetterAuthError = {
  code?: string;
  message?: string;
  status: number;
  statusText: string;
  retryAfter?: number;
};
type BetterAuthResult<T> = { data: T; error: null } | { data: null; error: BetterAuthError };

/** Server codes the screens branch on. */
const CODES: Record<string, AuthErrorCode> = {
  INVALID_EMAIL_OR_PASSWORD: 'INVALID_EMAIL_OR_PASSWORD',
  // A malformed address fails validation before any lookup; same answer
  INVALID_EMAIL: 'INVALID_EMAIL_OR_PASSWORD',
  PASSWORD_RESET_REQUIRED: 'PASSWORD_RESET_REQUIRED',
  INVALID_CODE: 'INVALID_CODE',
  INVALID_BACKUP_CODE: 'INVALID_CODE',
  INVALID_TWO_FACTOR_COOKIE: 'TWO_FACTOR_EXPIRED',
  TWO_FACTOR_PAUSED: 'TWO_FACTOR_PAUSED',
};

// The email-code plugin answers sign-in with a 403 where twoFactor answers with data
const EMAIL_CODE_REQUIRED: Record<string, 'required' | 'new-device'> = {
  '2FA_TOKEN_REQUIRED': 'required',
  '2FA_NEW_DEVICE_DETECTED': 'new-device',
};

class TransportError extends Error {}

/**
 * A server answer becomes an AuthError; anything without one throws, as with
 * the Ghost client: no response, or a 5xx without a Better Auth body.
 */
function toAuthError(error: BetterAuthError): AuthError {
  if (!error.status || (error.status >= 500 && !error.code)) {
    throw new TransportError(error.statusText || 'Network error');
  }
  return {
    status: error.status,
    statusText: error.statusText,
    code: error.code ? CODES[error.code] : undefined,
    message: error.message || undefined,
    retryAfter: typeof error.retryAfter === 'number' ? error.retryAfter : undefined,
  };
}

function settle<T, R>(result: BetterAuthResult<T>, toData: (data: T) => R): AuthResult<R> {
  return result.error
    ? { data: null, error: toAuthError(result.error) }
    : { data: toData(result.data), error: null };
}

let loading: Promise<StaffAuthClient> | undefined;
const client = () => {
  loading ??= import('@tryghost/admin-x-framework/api/better-auth').then((module) =>
    module.createStaffAuthClient(),
  );
  return loading;
};

/** Ghost's own routes, which twoFactorClient doesn't type. */
async function request<T>(
  path: string,
  init: { method: 'GET' | 'POST'; body?: Record<string, unknown> },
): Promise<BetterAuthResult<T>> {
  return await (await client()).$fetch<T>(path, init);
}

const post = <T>(path: string, body?: Record<string, unknown>) =>
  request<T>(path, { method: 'POST', body });

const verified = () => ({ redirect: false as const });

type SignInResponse = {
  twoFactorRedirect?: boolean;
  twoFactorMethods?: TwoFactorMethod[];
  twoFactorSetupRequired?: boolean;
};

/**
 * Builds the Better Auth client. `delegate` serves what Better Auth doesn't
 * yet: the Ghost client's reset, invitation and setup calls.
 */
export function createBetterAuthClient(
  delegate: Pick<
    AuthClient,
    'requestPasswordReset' | 'resetPassword' | 'invitation' | 'setup' | 'getResetTokenEmail'
  >,
): AuthClient {
  return {
    signIn: {
      async email({ email, password }): Promise<AuthResult<SignInData>> {
        const result = (await (
          await client()
        ).signIn.email({ email, password })) as BetterAuthResult<SignInResponse | null>;
        if (result.error) {
          const reason = result.error.code && EMAIL_CODE_REQUIRED[result.error.code];
          if (reason) {
            // The code is already emailed, and the unverified session's cookie came with the 403
            return {
              data: { twoFactorRedirect: true, twoFactorMethods: ['otp'], twoFactorReason: reason },
              error: null,
            };
          }
          return { data: null, error: toAuthError(result.error) };
        }
        if (result.data?.twoFactorSetupRequired) {
          return { data: { twoFactorSetupRequired: true }, error: null };
        }
        if (result.data?.twoFactorRedirect) {
          return {
            data: {
              twoFactorRedirect: true,
              // Never `otp` here: Ghost doesn't enable twoFactor's emailed OTP
              twoFactorMethods: result.data.twoFactorMethods?.length
                ? result.data.twoFactorMethods
                : ['totp'],
            },
            error: null,
          };
        }
        return { data: { redirect: false }, error: null };
      },
    },

    twoFactor: {
      async sendOtp() {
        return settle(await post<unknown>('/device-verification/send'), () => ({
          status: true as const,
        }));
      },
      async verifyOtp({ code }) {
        const result = await post<SignInResponse | null>('/device-verification/verify', { code });
        return settle(result, (data) =>
          data?.twoFactorSetupRequired
            ? { redirect: false as const, twoFactorSetupRequired: true as const }
            : verified(),
        );
      },
      async verifyTotp({ code, trustDevice }) {
        const result = (await (
          await client()
        ).twoFactor.verifyTotp({ code, trustDevice })) as BetterAuthResult<unknown>;
        return settle(result, verified);
      },
      async verifyBackupCode({ code, trustDevice }) {
        const result = (await (
          await client()
        ).twoFactor.verifyBackupCode({ code, trustDevice })) as BetterAuthResult<unknown>;
        return settle(result, verified);
      },
      async setup() {
        return settle(await post<TwoFactorSetup>('/two-factor/setup'), (data) => data);
      },
      async verifySetup({ code }) {
        return settle(await post<unknown>('/two-factor/setup/verify', { code }), () => ({
          status: true as const,
        }));
      },
    },

    async signOut() {
      const result = (await (await client()).signOut()) as BetterAuthResult<unknown>;
      return settle(result, () => ({ success: true as const }));
    },

    requestPasswordReset: (body) => delegate.requestPasswordReset(body),
    resetPassword: (body) => delegate.resetPassword(body),
    invitation: delegate.invitation,
    setup: delegate.setup,
    getResetTokenEmail: (token) => delegate.getResetTokenEmail(token),
  };
}
