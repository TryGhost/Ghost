/**
 * The client contract the auth screens are written against. It mirrors the
 * BetterAuth client (`better-auth/react`): calls resolve to `{data, error}`
 * instead of throwing, transport failures still throw, and errors carry a
 * `code` the screens branch on. `invitation`, `setup` and the reads below are
 * Ghost extensions with no BetterAuth equivalent. `describeUnexpectedError`
 * turns a thrown failure into the text to show.
 *
 * The implementation is chosen in `use-auth-client.ts` from the site's
 * `auth.client`; screens import only from this module.
 */

export type AuthErrorCode =
  /** Sign in: the password does not match. */
  | 'INVALID_PASSWORD'
  /** Sign in: the account is locked and a reset email has already been sent. */
  | 'PASSWORD_RESET_REQUIRED'
  /** Verification: the emailed code, app code or backup code is wrong or has expired. */
  | 'INVALID_CODE'
  /** Sign in (Better Auth client): the email or password is wrong; it doesn't say which. */
  | 'INVALID_EMAIL_OR_PASSWORD'
  /** App-code step: the ten-minute pending sign-in has expired. */
  | 'TWO_FACTOR_EXPIRED'
  /** App-code step: too many wrong codes; `retryAfter` says for how long. */
  | 'TWO_FACTOR_PAUSED'
  /**
   * Adding an app: one is already on, added in another tab or browser. A session
   * held for setup stays held, so it signs in again with the app.
   */
  | 'TOTP_ALREADY_ENABLED'
  /** Confirming an app: setup was started again elsewhere, so the code checked is stale. */
  | 'TWO_FACTOR_SETUP_REPLACED';

export interface AuthError {
  status: number;
  statusText: string;
  code?: AuthErrorCode;
  /** Text to show the user, when the server supplied one. */
  message?: string;
  /** Seconds until another attempt is allowed, with `TWO_FACTOR_PAUSED`. */
  retryAfter?: number;
}

export type AuthResult<T> = { data: T; error: null } | { data: null; error: AuthError };

/** `otp` is Ghost's emailed code; `totp` an authenticator app (with backup codes). */
export type TwoFactorMethod = 'otp' | 'totp';

export type SignInData =
  | { redirect: false }
  /** The site requires two-step verification and the user has no app: they add one now. */
  | { twoFactorSetupRequired: true }
  | {
      twoFactorRedirect: true;
      twoFactorMethods: TwoFactorMethod[];
      /**
       * Ghost extension: why the code was asked for, which changes the copy
       * on the verification screen. The code has already been emailed.
       */
      twoFactorReason?: 'required' | 'new-device';
    };

export interface AuthClient {
  signIn: {
    email(body: { email: string; password: string }): Promise<AuthResult<SignInData>>;
  };
  twoFactor: {
    /** Emails a new code, replacing the one sent at sign-in. */
    sendOtp(): Promise<AuthResult<{ status: true }>>;
    /** `twoFactorSetupRequired` when the site requires an app and the user has none yet */
    verifyOtp(body: {
      code: string;
    }): Promise<AuthResult<{ status: true; twoFactorSetupRequired?: true }>>;
    /** Better Auth client only: an authenticator app's code. */
    verifyTotp?: (body: {
      code: string;
      trustDevice?: boolean;
    }) => Promise<AuthResult<{ redirect: false }>>;
    /** Better Auth client only: one of the app's single-use backup codes. */
    verifyBackupCode?: (body: {
      code: string;
      trustDevice?: boolean;
    }) => Promise<AuthResult<{ redirect: false }>>;
    /**
     * Better Auth client only: adding an app during sign-in, while the session
     * is held back for it. `setup` starts over each call; `verifySetup`
     * confirms the app's first code and verifies the session.
     */
    setup?: () => Promise<AuthResult<TwoFactorSetup>>;
    verifySetup?: (body: { code: string }) => Promise<AuthResult<{ status: true }>>;
  };
  requestPasswordReset(body: { email: string }): Promise<AuthResult<{ status: true }>>;
  /** On Ghost the reset also signs the user in; screens reload either way. */
  resetPassword(body: {
    newPassword: string;
    token: string;
  }): Promise<AuthResult<{ status: true }>>;
  signOut(): Promise<AuthResult<{ success: true }>>;
  invitation: {
    /** Creates the invited staff user without signing in. */
    accept(body: {
      token: string;
      name: string;
      password: string;
    }): Promise<AuthResult<{ status: true }>>;
  };
  setup: {
    /** Creates the owner account without signing in. */
    create(body: {
      name: string;
      email: string;
      password: string;
      blogTitle: string;
    }): Promise<AuthResult<{ status: true }>>;
  };
  /** The email a password reset link was issued for, when the token carries one. */
  getResetTokenEmail(token: string): string | null;
}

export interface TwoFactorSetup {
  /** The `otpauth://` URI for the QR code */
  totpURI: string;
  /** The base32 key, for typing in by hand */
  secret: string;
  backupCodes: string[];
}

export interface QueryState<T> {
  data: T | undefined;
  isPending: boolean;
  isError: boolean;
}

export interface SetupStatusState extends QueryState<SetupStatus> {
  refetch: () => Promise<unknown>;
}

export interface SetupStatus {
  isSetup: boolean;
  /** Prefill values configured for a new site. */
  title?: string;
  name?: string;
  email?: string;
}

export interface Invitation {
  /** Null when the link is malformed. */
  email: string | null;
  valid: boolean;
}

export {
  describeUnexpectedError,
  useGhostInvitation as useInvitation,
  useGhostSetupStatus as useSetupStatus,
} from './ghost-auth-client';
export { useAuthClient, useSiteAuth } from './use-auth-client';
