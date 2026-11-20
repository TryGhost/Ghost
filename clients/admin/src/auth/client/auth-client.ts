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
  /**
   * Sign in (Better Auth client): the email or the password is wrong. Better
   * Auth doesn't say which, so staff aren't enumerated; both fields are marked.
   */
  | 'INVALID_EMAIL_OR_PASSWORD'
  /** Sign in (Better Auth client): Require SSO is on, so passwords are refused. */
  | 'SSO_REQUIRED'
  /** Authenticator-app step: the pending sign-in expired (10 minutes); sign in again. */
  | 'TWO_FACTOR_EXPIRED';

export interface AuthError {
  status: number;
  statusText: string;
  code?: AuthErrorCode;
  /** Text to show the user, when the server supplied one. */
  message?: string;
}

export type AuthResult<T> = { data: T; error: null } | { data: null; error: AuthError };

/** `otp` is Ghost's emailed code; `totp` an authenticator app (with backup codes). */
export type TwoFactorMethod = 'otp' | 'totp';

export type SignInData =
  | { redirect: false }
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
  /** Which implementation this is; screens branch on the methods below, not this. */
  readonly kind: 'ghost' | 'better-auth';
  signIn: {
    email(body: { email: string; password: string }): Promise<AuthResult<SignInData>>;
    /**
     * Starts SSO: resolves to the identity provider's URL, which the screen
     * opens. The provider sends the browser back to `callbackURL`, or to
     * `errorCallbackURL` with `?error=<code>`. Better Auth client only.
     */
    sso?: (body: {
      callbackURL: string;
      errorCallbackURL: string;
    }) => Promise<AuthResult<{ url: string; redirect: true }>>;
  };
  twoFactor: {
    /** Emails a new code, replacing the one sent at sign-in. */
    sendOtp(): Promise<AuthResult<{ status: true }>>;
    verifyOtp(body: { code: string }): Promise<AuthResult<{ redirect: false }>>;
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
  };
  /**
   * Ghost extension, Better Auth client only: the Owner's way in while Require
   * SSO is on and the identity provider is down (password plus recovery code).
   */
  ssoRecovery?: {
    signIn(body: {
      email: string;
      password: string;
      code: string;
    }): Promise<AuthResult<{ redirect: false }>>;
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
