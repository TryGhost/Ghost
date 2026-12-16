import errors from '@tryghost/errors';
import { isAPIError } from 'better-auth/api';
import type { GhostAuth, StaffLifecycleErrorCodes } from '../../../../shared/better-auth';

type AuthContext = Awaited<GhostAuth['$context']>;

export type PasswordResetDeps = {
  /** Read per call: the instance is built by boot */
  getAuth(): Pick<GhostAuth['api'], 'requestPasswordReset' | 'resetPassword'>;
  getContext(): Promise<{
    internalAdapter: Pick<AuthContext['internalAdapter'], 'findVerificationValue'>;
  }>;
};

// The legacy reset messages (`auth/passwordreset.ts`), so older Admin builds show the same text
const messages = {
  userNotFound: 'User not found.',
  userSuspended: 'This account has been suspended.',
  cannotReset: 'Cannot reset password.',
  expired: 'Password reset link expired.',
  used: 'Password reset link has already been used.',
  help: 'Request a new password reset via the login form.',
};

const ACCOUNT_SUSPENDED: StaffLifecycleErrorCodes['ACCOUNT_SUSPENDED']['code'] =
  'ACCOUNT_SUSPENDED';
const PASSWORD_NOT_ALLOWED: StaffLifecycleErrorCodes['PASSWORD_NOT_ALLOWED']['code'] =
  'PASSWORD_NOT_ALLOWED';

// Better Auth's reset tokens (`generateId(24)`); a legacy token is base64 of far more than this
const NATIVE_TOKEN = /^[A-Za-z0-9]{24}$/;

const linkError = (context: string) =>
  new errors.BadRequestError({ message: messages.cannotReset, context, help: messages.help });

function toGhostError(err: unknown) {
  if (!isAPIError(err)) {
    return err;
  }
  switch (err.body?.code) {
    case 'INVALID_TOKEN':
      return linkError(messages.used);
    case 'USER_NOT_FOUND':
      return new errors.NotFoundError({ message: messages.userNotFound });
    case ACCOUNT_SUSPENDED:
      return new errors.NoPermissionError({ message: messages.userSuspended });
    case PASSWORD_NOT_ALLOWED:
    case 'PASSWORD_TOO_SHORT':
    case 'PASSWORD_TOO_LONG':
      return new errors.ValidationError({ message: err.message });
    default:
      return new errors.UnauthorizedError({ err });
  }
}

/**
 * `/authentication/password_reset` on Better Auth's `/request-password-reset` and
 * `/reset-password` (plan §5.1). Reset emails carry Better Auth's token; a legacy token
 * isn't one, so the caller resets it the legacy way until it expires, at most 24 hours
 * after the switch.
 */
export function createPasswordReset(deps: PasswordResetDeps) {
  return {
    /** Emails a reset link; does nothing for an unknown or suspended email */
    async request(email: string): Promise<void> {
      await deps.getAuth().requestPasswordReset({ body: { email } });
    },

    /**
     * Resets the password and returns the user's id, or `null` when the token isn't
     * Better Auth's. Ends the user's sessions, and unlocks a `locked` user.
     */
    async reset({ token, newPassword }: { token: string; newPassword: string }) {
      const { internalAdapter } = await deps.getContext();
      const verification = await internalAdapter.findVerificationValue(`reset-password:${token}`);
      if (!verification) {
        // Spent, or deleted once expired
        if (NATIVE_TOKEN.test(token)) {
          throw linkError(messages.used);
        }
        return null;
      }
      // Better Auth answers an expired token as an invalid one
      if (new Date(verification.expiresAt) < new Date()) {
        throw linkError(messages.expired);
      }
      try {
        await deps.getAuth().resetPassword({ body: { token, newPassword } });
      } catch (err) {
        throw toGhostError(err);
      }
      return verification.value;
    },
  };
}

export type PasswordReset = ReturnType<typeof createPasswordReset>;
