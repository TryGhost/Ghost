/**
 * The statuses of a staff user who has failed some sign-ins and isn't locked yet. Signing in
 * sets them back to `active`.
 */
export const WARN_STAFF_STATUSES: readonly string[] = Object.freeze([
  'warn-1',
  'warn-2',
  'warn-3',
  'warn-4',
]);

/**
 * The statuses of a staff user who may sign in and act. The `User` model reads them as its
 * active states, and Better Auth's session gate and sign-in checks read them too.
 */
export const ACTIVE_STAFF_STATUSES: readonly string[] = Object.freeze([
  'active',
  ...WARN_STAFF_STATUSES,
]);

export function isActiveStaffStatus(status: unknown): boolean {
  return typeof status === 'string' && ACTIVE_STAFF_STATUSES.includes(status);
}
