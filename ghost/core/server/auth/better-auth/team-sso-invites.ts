import type { Knex } from 'knex';
import { generatePassword } from '../../lib/generate-password';

/**
 * Accepts a pending invite for a Team SSO sign-in, inside Better Auth's
 * transaction (the Knex bridge, plan §3.3): the invite is consumed and the
 * user created with its role, or neither. The user gets a random password,
 * as imported users do; they can still set one through a password reset.
 */
export async function acceptInviteForTeamSso({
  email,
  name,
  transacting,
}: {
  email: string;
  name: string;
  transacting: Knex.Transaction;
}): Promise<string | null> {
  const models = require('../../models');
  const options = { context: { internal: true }, transacting };

  const invite = await models.Invite.findOne(
    { email, status: 'sent' },
    { ...options, forUpdate: true },
  );
  if (!invite || invite.get('expires') < Date.now()) {
    return null;
  }

  const roleId = invite.get('role_id');
  await invite.destroy(options);
  const user = await models.User.add(
    { email, name, password: generatePassword(email), roles: [roleId] },
    options,
  );
  return user.id;
}
