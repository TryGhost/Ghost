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

/** The server's data passes through; only an error changes shape */
function toResult<T>(result: BetterAuthResult<T>): AuthResult<T> {
  return result.error ? { data: null, error: toAuthError(result.error) } : result;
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
      // A session answers `{redirect: false, ...}` and a code request twoFactor's
      // `{twoFactorRedirect: true, ...}`, both already the contract's shapes
      async email(body) {
        const result = await (await client()).signIn.email(body);
        return toResult(result as BetterAuthResult<SignInData>);
      },
    },

    twoFactor: {
      sendOtp: async () => toResult(await post<{ status: true }>('/device-verification/send')),
      verifyOtp: async ({ code }) =>
        toResult(await post<{ status: true }>('/device-verification/verify', { code })),
    },

    async signOut() {
      const result = await (await client()).signOut();
      return toResult(result as BetterAuthResult<{ success: true }>);
    },

    requestPasswordReset: (body) => delegate.requestPasswordReset(body),
    resetPassword: (body) => delegate.resetPassword(body),
    invitation: delegate.invitation,
    setup: delegate.setup,
    getResetTokenEmail: (token) => delegate.getResetTokenEmail(token),
  };
}
