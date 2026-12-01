import { leaveBackupCodesCheck } from './auth-notice';
import { clearPendingStep } from './pending-sign-in';
import { reloadAdmin } from './reload';
import { takeSigninRedirect } from './signin-redirect';

/** Every sign-in that ends with a session: reload onto the remembered route. */
export function finishSignIn(): void {
  clearPendingStep();
  leaveBackupCodesCheck();
  reloadAdmin(takeSigninRedirect());
}
