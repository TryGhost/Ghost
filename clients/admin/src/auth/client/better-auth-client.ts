import type { StaffAuthClient } from '@tryghost/admin-x-framework/api/better-auth';
import type { AuthClient, AuthError, AuthErrorCode, AuthResult, SignInData } from './auth-client';

/**
 * The screens' contract over Better Auth's native routes. Sign in, the email
 * code and sign out are native; reset, invitations, setup and the reset-token
 * email stay with the Ghost client.
 *
 * Better Auth's client loads on first use, so a site on the Ghost client never
 * downloads it.
 */

type BetterAuthError = { code?: string; message?: string; status: number; statusText: string };
type BetterAuthResult<T> = { data: T; error: null } | { data: null; error: BetterAuthError };

/** Server codes the screens branch on. */
const CODES: Record<string, AuthErrorCode> = {
  INVALID_EMAIL_OR_PASSWORD: 'INVALID_EMAIL_OR_PASSWORD',
  // A malformed address fails validation before any lookup; same answer
  INVALID_EMAIL: 'INVALID_EMAIL_OR_PASSWORD',
  PASSWORD_RESET_REQUIRED: 'PASSWORD_RESET_REQUIRED',
  INVALID_CODE: 'INVALID_CODE',
};

// ghostDeviceVerification answers sign-in with a 403 where Better Auth's
// twoFactor answers with data; the client turns it into data
const EMAIL_CODE_REQUIRED: Record<string, 'required' | 'new-device'> = {
  '2FA_TOKEN_REQUIRED': 'required',
  '2FA_NEW_DEVICE_DETECTED': 'new-device',
};

class TransportError extends Error {}

/**
 * A server answer becomes an AuthError; anything without one throws, as with
 * the Ghost client: no response, or a 5xx without a Better Auth body (a
 * proxy's 502).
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

/** POSTs to Ghost's own plugin routes, which Better Auth's client doesn't type. */
async function post<T>(path: string, body?: Record<string, unknown>): Promise<BetterAuthResult<T>> {
  return await (await client()).$fetch<T>(path, { method: 'POST', body });
}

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
        ).signIn.email({ email, password })) as BetterAuthResult<unknown>;
        if (!result.error) {
          return { data: { redirect: false }, error: null };
        }
        const reason = result.error.code && EMAIL_CODE_REQUIRED[result.error.code];
        if (reason) {
          // The code is already emailed, and the unverified session's cookie came with the 403
          return {
            data: { twoFactorRedirect: true, twoFactorMethods: ['otp'], twoFactorReason: reason },
            error: null,
          };
        }
        return { data: null, error: toAuthError(result.error) };
      },
    },

    twoFactor: {
      async sendOtp() {
        return settle(await post<unknown>('/device-verification/send'), () => ({
          status: true as const,
        }));
      },
      async verifyOtp({ code }) {
        return settle(await post<unknown>('/device-verification/verify', { code }), () => ({
          redirect: false as const,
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
