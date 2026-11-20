import type { StaffAuthClient } from '@tryghost/admin-x-framework/api/better-auth';
import type { AuthClient, AuthError, AuthErrorCode, AuthResult, SignInData } from './auth-client';

/**
 * The screens' contract over Better Auth's native routes (spike, P-PLA-407).
 * Sign in, the email code, authenticator apps, SSO and sign out are native;
 * reset, invitations, setup and the reset-token email stay with the Ghost
 * client until they move to Better Auth (plan Phase 6).
 *
 * Better Auth's client is loaded on first use, so a site on the Ghost client
 * never downloads it.
 */

type BetterAuthError = { code?: string; message?: string; status: number; statusText: string };
type BetterAuthResult<T> = { data: T; error: null } | { data: null; error: BetterAuthError };

/** Server codes the screens branch on, by Better Auth code. */
const CODES: Record<string, AuthErrorCode> = {
  INVALID_EMAIL_OR_PASSWORD: 'INVALID_EMAIL_OR_PASSWORD',
  // A malformed address fails validation before any lookup; same answer
  INVALID_EMAIL: 'INVALID_EMAIL_OR_PASSWORD',
  PASSWORD_RESET_REQUIRED: 'PASSWORD_RESET_REQUIRED',
  SSO_REQUIRED: 'SSO_REQUIRED',
  // ghostDeviceVerification and twoFactor share INVALID_CODE
  INVALID_CODE: 'INVALID_CODE',
  INVALID_BACKUP_CODE: 'INVALID_CODE',
  INVALID_TWO_FACTOR_COOKIE: 'TWO_FACTOR_EXPIRED',
};

// ghostDeviceVerification answers sign-in with these as a 403 error, where
// Better Auth's twoFactor answers with data; the client turns them into data
const EMAIL_CODE_REQUIRED: Record<string, 'required' | 'new-device'> = {
  '2FA_TOKEN_REQUIRED': 'required',
  '2FA_NEW_DEVICE_DETECTED': 'new-device',
};

class TransportError extends Error {}

/**
 * A server answer becomes an AuthError; anything without one throws, as the
 * Ghost client does: no response at all, or a 5xx with no Better Auth body
 * (a proxy's 502).
 */
function toAuthError(error: BetterAuthError): AuthError {
  if (!error.status || (error.status >= 500 && !error.code)) {
    throw new TransportError(error.statusText || 'Network error');
  }
  const { status, statusText } = error;
  return {
    status,
    statusText,
    code: error.code ? CODES[error.code] : undefined,
    message: error.message || undefined,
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

/** POSTs to a route twoFactorClient doesn't type: Ghost's plugins and SSO. */
async function post<T>(path: string, body?: Record<string, unknown>): Promise<BetterAuthResult<T>> {
  const result: BetterAuthResult<T> = await (
    await client()
  ).$fetch<T>(path, { method: 'POST', body });
  return result;
}

/** The provider id the backend uses for the site's one SSO provider. */
const SSO_PROVIDER_ID = 'ghost';

const verified = () => ({ redirect: false as const });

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
    kind: 'better-auth',
    signIn: {
      async email({ email, password }): Promise<AuthResult<SignInData>> {
        const result = (await (
          await client()
        ).signIn.email({ email, password })) as BetterAuthResult<{
          twoFactorRedirect?: boolean;
          twoFactorMethods?: Array<'otp' | 'totp'>;
        }>;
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

      async sso({ callbackURL, errorCallbackURL }) {
        const result = await post<{ url: string; redirect: boolean }>('/sign-in/sso', {
          providerId: SSO_PROVIDER_ID,
          callbackURL,
          errorCallbackURL,
        });
        return settle(result, ({ url }) => ({ url, redirect: true as const }));
      },
    },

    twoFactor: {
      async sendOtp() {
        const result = await post<unknown>('/device-verification/send');
        return settle(result, () => ({ status: true as const }));
      },
      async verifyOtp({ code }) {
        const result = await post<unknown>('/device-verification/verify', { code });
        return settle(result, verified);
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
    },

    ssoRecovery: {
      async signIn(body) {
        const result = await post<unknown>('/sso-recovery/sign-in', body);
        return settle(result, verified);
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
