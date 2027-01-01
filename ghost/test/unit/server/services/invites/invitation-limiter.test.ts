import assert from 'node:assert/strict';
import type { Knex } from 'knex';
import { LimitService } from '@tryghost/limit-service';
import InvitationLimiter from '../../../../../core/server/services/invites/invitation-limiter';

describe('Invitation limiter', function () {
  it('prepares an unrestricted invitation in a transaction without reading limit settings', async function () {
    const transaction = {} as Knex.Transaction;
    const limiter = new InvitationLimiter({
      transaction: (callback) => callback(transaction),
      limitService: new LimitService(),
      Settings: { findOne: async () => assert.fail('Unexpected settings access') },
      getPeriodStart: () => assert.fail('Unexpected period lookup'),
    });
    const prepared = await limiter.run('recipient@example.com', async (transacting) => {
      assert.equal(transacting, transaction);
      return 'prepared';
    });
    assert.equal(prepared, 'prepared');
  });
});
