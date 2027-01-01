import assert from 'node:assert/strict';
import resetAuthentication from '../../../../core/server/auth/reset-authentication';
import { AutoFillingMap } from '#support/collections';
import type {
  InternalApiKey,
  InternalIntegrationSlug,
} from '../../../../core/server/services/internal-keys';

type TxCallback = (
  tx: (table: string) => { insert: (row: unknown) => Promise<void> },
) => Promise<unknown>;

/**
 * In-memory pretend of the auth-domain modules. We pass it as overrides so
 * the test exercises the real orchestration body but observes outcomes
 * through state we control.
 */
function buildAuthDomain({
  apiKeysToRotate,
  usersToLock,
  currentKey,
  auditInsertError,
}: {
  apiKeysToRotate: number;
  usersToLock: number;
  currentKey: { id: string; secret: string };
  auditInsertError?: Error;
}) {
  const recorded = {
    actions: [] as unknown[],
    sessionsDeleted: false,
    cacheCleared: false,
    committed: false,
  };

  const models = {
    Base: {
      transaction: async (cb: TxCallback) => {
        const result = await cb((table) => ({
          insert: async (row) => {
            assert.equal(table, 'actions');
            if (auditInsertError) {
              throw auditInsertError;
            }
            recorded.actions.push(row);
          },
        }));
        recorded.committed = true;
        return result;
      },
    },
    ApiKey: {
      refreshAllSecrets: async () => ({ count: apiKeysToRotate }),
    },
  };

  const internalKeys = new AutoFillingMap<InternalIntegrationSlug, Promise<InternalApiKey>>(
    (slug) => {
      throw new Error(`Test internalKeys not seeded for slug ${slug}`);
    },
  );
  internalKeys.set('ghost-scheduler', Promise.resolve(currentKey));
  const originalClear = internalKeys.clear.bind(internalKeys);
  internalKeys.clear = () => {
    recorded.cacheCleared = true;
    originalClear();
  };

  const deleteAllSessions = async () => {
    recorded.sessionsDeleted = true;
  };

  const userService = { lockAll: async () => ({ count: usersToLock }) };

  return { models, internalKeys, deleteAllSessions, userService, recorded };
}

describe('resetAuthentication', function () {
  it('asks the scheduler adapter to reschedule with the pre-rotation key', async function () {
    const env = buildAuthDomain({
      apiKeysToRotate: 1,
      usersToLock: 1,
      currentKey: { id: 'k', secret: 'pre-rotation' },
    });
    let observed: { id: string; secret: string } | undefined;

    await resetAuthentication({
      schedulerAdapter: {
        rescheduleAll: async (opts) => {
          observed = opts.previousKey;
        },
      },
      userService: env.userService,
      options: { context: { user: 'user-1' } },
      models: env.models,
      internalKeys: env.internalKeys,
      deleteAllSessions: env.deleteAllSessions,
    });

    assert.deepEqual(observed, { id: 'k', secret: 'pre-rotation' });
  });

  it('skips the audit row when no actor is in context', async function () {
    const env = buildAuthDomain({
      apiKeysToRotate: 1,
      usersToLock: 0,
      currentKey: { id: 'k', secret: 's' },
    });

    await resetAuthentication({
      schedulerAdapter: { rescheduleAll: async () => {} },
      userService: env.userService,
      options: {},
      models: env.models,
      internalKeys: env.internalKeys,
      deleteAllSessions: env.deleteAllSessions,
    });

    assert.equal(env.recorded.actions.length, 0);
  });

  it.each(['user lock', 'audit insert'])('aborts reset when %s fails', async function (step) {
    const failure = new Error(`${step} failed`);
    const env = buildAuthDomain({
      apiKeysToRotate: 2,
      usersToLock: 0,
      currentKey: { id: 'k', secret: 's' },
      auditInsertError: step === 'audit insert' ? failure : undefined,
    });
    let rescheduleCalled = false;
    const userService =
      step === 'user lock'
        ? {
            lockAll: async () => {
              throw failure;
            },
          }
        : env.userService;

    await assert.rejects(
      resetAuthentication({
        schedulerAdapter: {
          rescheduleAll: async () => {
            rescheduleCalled = true;
          },
        },
        userService,
        options: { context: { user: 'user-1' } },
        models: env.models,
        internalKeys: env.internalKeys,
        deleteAllSessions: env.deleteAllSessions,
      }),
      (error) => error === failure,
    );

    assert.equal(env.recorded.committed, false);
    assert.equal(env.recorded.actions.length, 0, 'audit row not written on rollback');
    assert.equal(env.recorded.sessionsDeleted, false, 'sessions are not wiped on rollback');
    assert.equal(env.recorded.cacheCleared, false, 'internal-keys cache not cleared on rollback');
    assert.equal(rescheduleCalled, false, 'adapter is not asked to reschedule on rollback');
  });

  it('wipes sessions before asking the adapter to reschedule', async function () {
    const env = buildAuthDomain({
      apiKeysToRotate: 1,
      usersToLock: 1,
      currentKey: { id: 'k', secret: 's' },
    });
    let sessionsWipedBeforeReschedule = false;

    await resetAuthentication({
      schedulerAdapter: {
        rescheduleAll: async () => {
          sessionsWipedBeforeReschedule = env.recorded.sessionsDeleted;
        },
      },
      userService: env.userService,
      options: { context: { user: 'user-1' } },
      models: env.models,
      internalKeys: env.internalKeys,
      deleteAllSessions: env.deleteAllSessions,
    });

    assert.equal(sessionsWipedBeforeReschedule, true);
  });

  it('revokes Better Auth sessions after the legacy ones, before rescheduling', async function () {
    const env = buildAuthDomain({
      apiKeysToRotate: 1,
      usersToLock: 1,
      currentKey: { id: 'k', secret: 's' },
    });
    const deferred = () => {
      let resolve!: () => void;
      const promise = new Promise<void>((r) => {
        resolve = r;
      });
      return { promise, resolve };
    };
    const legacy = deferred();
    const betterAuth = deferred();
    const started = { legacy: deferred(), betterAuth: deferred() };
    let betterAuthStarted = false;
    let rescheduleStarted = false;

    const reset = resetAuthentication({
      schedulerAdapter: {
        rescheduleAll: async () => {
          rescheduleStarted = true;
        },
      },
      userService: env.userService,
      options: { context: { user: 'user-1' } },
      models: env.models,
      internalKeys: env.internalKeys,
      deleteAllSessions: () => {
        started.legacy.resolve();
        return legacy.promise;
      },
      revokeAllSessions: () => {
        betterAuthStarted = true;
        started.betterAuth.resolve();
        return betterAuth.promise;
      },
    });

    await started.legacy.promise;
    await new Promise((r) => {
      setImmediate(r);
    });
    assert.equal(betterAuthStarted, false, 'waits for the legacy sessions to go');

    legacy.resolve();
    await started.betterAuth.promise;
    await new Promise((r) => {
      setImmediate(r);
    });
    assert.equal(rescheduleStarted, false, 'waits for the Better Auth sessions to go');

    betterAuth.resolve();
    await reset;
    assert.equal(rescheduleStarted, true);
  });
});
