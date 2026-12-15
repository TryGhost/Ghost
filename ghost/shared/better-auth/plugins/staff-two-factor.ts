import { APIError, BASE_ERROR_CODES } from '@better-auth/core/error';
import { createAuthMiddleware } from 'better-auth/api';
import { twoFactor } from 'better-auth/plugins/two-factor';
import { ghostTwoFactorSchema } from '../ghost-models';
import { TWO_FACTOR_PREFIX } from '../routes';

export type StaffTwoFactorOptions = {
  /** The `staffAuthenticatorApp` labs flag, read per request */
  isEnabled(): boolean;
  /** Shown in the authenticator app beside the code */
  getIssuer(): string;
  /** Matches Ghost's device trust, so both remember a device for as long */
  trustDeviceMaxAgeSeconds: number;
};

/**
 * Authenticator apps (TOTP) and their backup codes on Better Auth's
 * `twoFactor`. Spike (P-PLA-407): registered ahead of
 * ghostDeviceVerification, whose sign-in hook then sees no new session for a
 * user with an app and sends no email code; the app's code verifies the
 * session it creates instead.
 *
 * The plugin is registered at boot and the flag is read per request, so
 * turning the flag off serves nothing under `/two-factor/` and stops asking
 * enrolled users for a code (their password alone signs in again, with the
 * email code when device verification asks for one).
 */
export function ghostStaffTwoFactor(options: StaffTwoFactorOptions) {
  const plugin = twoFactor({
    schema: ghostTwoFactorSchema,
    // Read once at boot; a site title change shows up in new enrolments after a restart
    issuer: options.getIssuer(),
    trustDeviceMaxAge: options.trustDeviceMaxAgeSeconds,
    // Ghost's email code is ghostDeviceVerification, not twoFactor's OTP
    // (and OTP enrolment would write the virtual two_factor_enabled column)
  });

  return {
    ...plugin,
    hooks: {
      before: [
        {
          matcher: (ctx: { path?: string }) => !!ctx.path?.startsWith(TWO_FACTOR_PREFIX),
          handler: createAuthMiddleware(async () => {
            if (!options.isEnabled()) {
              throw APIError.from('NOT_FOUND', BASE_ERROR_CODES.USER_NOT_FOUND);
            }
          }),
        },
      ],
      after: plugin.hooks.after.map((hook) => ({
        ...hook,
        matcher: (ctx: Parameters<typeof hook.matcher>[0]) =>
          options.isEnabled() && hook.matcher(ctx),
      })),
    },
  };
}
