import { createHash } from 'node:crypto';
import type { Knex } from 'knex';
import type { GhostLogger } from '@tryghost/logging';
import { generateGhostId } from './ghost-models';
import { TEAM_SSO_PROVIDER_ID, type TeamSsoProvider } from './plugins/team-sso';

// A `verifications` row, so it needs no table; the cleanup job only deletes expired rows
export const TEAM_SSO_FINGERPRINT_IDENTIFIER = 'team-sso:provider-fingerprint';
const NEVER = new Date('2100-01-01T00:00:00.000Z');

/** Identifies the provider's subjects: they are only unique per issuer and client. */
export const providerFingerprint = (provider: TeamSsoProvider) =>
  createHash('sha256').update(`${provider.issuer}\n${provider.oidcConfig.clientId}`).digest('hex');

/**
 * Account rows bind a staff user to a subject at the provider. A different
 * issuer or client ID means different subjects, so stale rows would refuse
 * everyone with `SSO_ACCOUNT_MISMATCH`: delete them and record the new
 * fingerprint. Rows are only ever created at sign-in, so this is safe to rerun.
 */
export async function clearStaleTeamSsoAccounts(
  db: Knex,
  provider: TeamSsoProvider,
  logger: Pick<GhostLogger, 'info'>,
): Promise<boolean> {
  const fingerprint = providerFingerprint(provider);
  const stored = await db('verifications')
    .where({ identifier: TEAM_SSO_FINGERPRINT_IDENTIFIER })
    .first('id', 'value');
  if (stored?.value === fingerprint) {
    return false;
  }

  await db.transaction(async (trx) => {
    const deleted = await trx('user_accounts').where({ provider_id: TEAM_SSO_PROVIDER_ID }).del();
    await trx('verifications').where({ identifier: TEAM_SSO_FINGERPRINT_IDENTIFIER }).del();
    const now = new Date();
    await trx('verifications').insert({
      id: generateGhostId(),
      identifier: TEAM_SSO_FINGERPRINT_IDENTIFIER,
      value: fingerprint,
      expires_at: NEVER,
      created_at: now,
      updated_at: now,
    });
    if (stored) {
      logger.info(`Team SSO provider changed: cleared ${deleted} staff sign-in bindings`);
    }
  });
  return true;
}
