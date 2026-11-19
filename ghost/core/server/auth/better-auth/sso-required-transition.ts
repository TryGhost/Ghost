import type { Knex } from 'knex';
import { generateGhostId } from './ghost-models';

// Stored in `verifications`, which needs no migration; the cleanup job only deletes expired rows
export const SSO_REQUIRED_MARKER = 'staff-sso:required-enforced';
const NEVER = new Date('2100-01-01T00:00:00.000Z');

/**
 * Boot-time half of Require SSO for `auth:sso:required` in config, which can
 * change only across a restart. The first boot that sees it `true` runs
 * `enforce` (sign out non-SSO sessions, revoke staff tokens) once and records
 * that it did; a boot that sees it `false` clears the record, so switching it
 * on again enforces again. Idempotent, so two instances booting together at
 * worst enforce twice.
 */
export async function applyConfigRequiredTransition({
  db,
  required,
  enforce,
}: {
  db: Knex;
  required: boolean;
  enforce(): Promise<void>;
}): Promise<'enforced' | 'cleared' | 'unchanged'> {
  const marker = await db('verifications').where({ identifier: SSO_REQUIRED_MARKER }).first();

  if (!required) {
    if (!marker) {
      return 'unchanged';
    }
    await db('verifications').where({ identifier: SSO_REQUIRED_MARKER }).del();
    return 'cleared';
  }
  if (marker) {
    return 'unchanged';
  }

  // Enforce first: a crash before the marker means the next boot enforces again
  await enforce();
  const now = new Date();
  await db('verifications').insert({
    id: generateGhostId(),
    identifier: SSO_REQUIRED_MARKER,
    value: now.toISOString(),
    expires_at: NEVER,
    created_at: now,
    updated_at: now,
  });
  return 'enforced';
}
