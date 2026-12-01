/**
 * The step a password sign-in is waiting on, kept in `sessionStorage` so that
 * reloading `/signin/verify` shows the same step. It lasts as long as the
 * server holds the pending sign-in.
 */

const PENDING_KEY = 'ghost-signin-pending';

export type PendingStep =
  /** The emailed code */
  | { step: 'email'; reason?: 'required' | 'new-device' }
  /** An authenticator app's code (or a backup code) */
  | { step: 'app' }
  /** Adding an app, because the site requires two-step verification */
  | { step: 'setup' };

// The pending app sign-in lasts ten minutes, a session held for setup thirty
const TTL_MS: Record<PendingStep['step'], number> = {
  email: 10 * 60 * 1000,
  app: 10 * 60 * 1000,
  setup: 30 * 60 * 1000,
};

export function rememberPendingStep(pending: PendingStep): void {
  try {
    const expires = Date.now() + TTL_MS[pending.step];
    window.sessionStorage.setItem(PENDING_KEY, JSON.stringify({ ...pending, expires }));
  } catch {
    // Storage can be unavailable; a reload then falls back to the email code.
  }
}

export function readPendingStep(): PendingStep | null {
  try {
    const stored = JSON.parse(window.sessionStorage.getItem(PENDING_KEY) ?? 'null') as
      | (PendingStep & { expires: number })
      | null;
    return stored && stored.expires >= Date.now() ? stored : null;
  } catch {
    return null;
  }
}

export function clearPendingStep(): void {
  try {
    window.sessionStorage.removeItem(PENDING_KEY);
  } catch {
    // Nothing to clear.
  }
}
