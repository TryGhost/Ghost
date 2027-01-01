import type { Knex } from 'knex';
import { ActionLog } from '../lib/action-log/action-log';
import type { InternalApiKey, InternalKeys } from '../services/internal-keys';
import internalKeysDefault from '../services/internal-keys';
const modelsDefault = require('../models');
const { deleteAllSessions: deleteAllSessionsDefault } = require('./session').default;
const actionLog = new ActionLog();

interface ResetAuthenticationArgs {
  schedulerAdapter: { rescheduleAll(opts: { previousKey?: InternalApiKey }): Promise<unknown> };
  userService: { lockAll(options: any): Promise<{ count: number }> };
  options: { context?: { user?: string }; [key: string]: unknown };
  models?: any;
  internalKeys?: InternalKeys;
  deleteAllSessions?: () => Promise<void>;
  /** Deletes Better Auth's sessions, under either engine; legacy rows go either way */
  revokeAllSessions?: () => Promise<void>;
}

interface ResetAuthenticationResult {
  apiKeysRotated: number;
  usersLocked: number;
}

/**
 * Rotation, user lock and the audit row commit in a single transaction so
 * app crashes mid-flight can't leave the system half-rotated or lose the
 * audit trail. Session deletion runs immediately after the commit, before
 * the rescheduleAll, so a failure inside the adapter can't leave stale
 * session rows live for an attacker.
 *
 * The schedulerAdapter and userService come from boot's lifecycle, so they
 * are explicit parameters. The auth-domain primitives (models, internalKeys,
 * sessions) default to their module singletons; tests pass overrides.
 */
export default async function resetAuthentication({
  schedulerAdapter,
  userService,
  options,
  models = modelsDefault,
  internalKeys = internalKeysDefault.service,
  deleteAllSessions = deleteAllSessionsDefault,
  revokeAllSessions = async () => {},
}: ResetAuthenticationArgs): Promise<ResetAuthenticationResult> {
  const previousSchedulerKey = await internalKeys.get('ghost-scheduler');
  const actorId = options?.context?.user ?? null;

  const { apiKeysRotated, usersLocked } = await models.Base.transaction(
    async (tx: Knex.Transaction) => {
      const txOptions = Object.assign({}, options, { transacting: tx });

      const { count: rotated } = await models.ApiKey.refreshAllSecrets(txOptions);
      const { count: locked } = await userService.lockAll(txOptions);

      if (actorId) {
        await actionLog.record(
          tx,
          { actor: { type: 'user', id: actorId } },
          {
            event: 'edited',
            resourceType: 'security_action',
            resourceId: null,
            actionName: 'reset_authentication',
            context: {
              api_keys_rotated: rotated,
              users_locked: locked,
            },
          },
        );
      }

      return { apiKeysRotated: rotated, usersLocked: locked };
    },
  );

  internalKeys.clear();
  await deleteAllSessions();
  await revokeAllSessions();
  await schedulerAdapter.rescheduleAll({ previousKey: previousSchedulerKey });

  return { apiKeysRotated, usersLocked };
}
