import type { Config } from '@tryghost/admin-x-framework/api/config';
import { getSettingValue, type Setting } from '@tryghost/admin-x-framework/api/settings';

export interface EmailVerificationHoldState {
  required: boolean;
  /** Host copy for newsletters; the caller's default applies when null. */
  message: string | null;
  /** Host copy for automations; the caller's default applies when null. */
  automationMessage: string | null;
}

/** The sending hold as the settings and the host's config describe it. */
export function readEmailVerificationHold(
  settings: Setting[] | null | undefined,
  config: Config | undefined,
): EmailVerificationHoldState {
  const emailVerification = config?.hostSettings?.emailVerification;
  return {
    required: getSettingValue<boolean>(settings, 'email_verification_required') === true,
    message: emailVerification?.emailSendingDisabledMessage ?? null,
    automationMessage: emailVerification?.automationSendingDisabledMessage ?? null,
  };
}
