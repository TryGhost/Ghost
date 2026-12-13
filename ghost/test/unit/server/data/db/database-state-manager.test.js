const assert = require('node:assert/strict');
const sinon = require('sinon');
const errors = require('@tryghost/errors');
const DatabaseStateManager = require('../../../../../core/server/data/db/database-state-manager');
const sentry = require('../../../../../core/shared/sentry');
const configUtils = require('../../../../utils/config-utils');

describe('DatabaseStateManager', function () {
  let manager;

  beforeEach(function () {
    manager = new DatabaseStateManager({
      knexMigratorFilePath: configUtils.config.get('paths:appRoot'),
    });
  });

  afterEach(async function () {
    sinon.restore();
    await configUtils.restore();
  });

  describe('getState', function () {
    // knex-migrator resolves when the database is ahead of the code, so that case is ready too
    it('is ready when knex-migrator reports the database as OK', async function () {
      sinon.stub(manager.knexMigrator, 'isDatabaseOK').resolves();

      assert.equal(await manager.getState(), 0);
    });

    it('needs initialisation when the database is not initialised', async function () {
      sinon
        .stub(manager.knexMigrator, 'isDatabaseOK')
        .rejects(Object.assign(new Error('not initialised'), { code: 'DB_NOT_INITIALISED' }));

      assert.equal(await manager.getState(), 1);
    });

    it('needs initialisation when the migrations table is missing', async function () {
      sinon
        .stub(manager.knexMigrator, 'isDatabaseOK')
        .rejects(Object.assign(new Error('no table'), { code: 'MIGRATION_TABLE_IS_MISSING' }));

      assert.equal(await manager.getState(), 1);
    });

    it('needs migration when migrations are missing', async function () {
      sinon
        .stub(manager.knexMigrator, 'isDatabaseOK')
        .rejects(Object.assign(new Error('missing'), { code: 'DB_NEEDS_MIGRATION' }));

      assert.equal(await manager.getState(), 2);
    });

    it('rethrows Ghost errors it does not recognise', async function () {
      const captureException = sinon.stub(sentry, 'captureException');
      sinon.stub(manager.knexMigrator, 'isDatabaseOK').rejects(
        new errors.MigrationError({
          message: 'Migration lock was never released.',
          code: 'MIGRATION_LOCKED',
        }),
      );

      await assert.rejects(manager.getState(), { code: 'MIGRATION_LOCKED' });
      sinon.assert.calledOnceWithMatch(captureException, { code: 'MIGRATION_LOCKED' });
    });

    it('wraps other errors as a database error', async function () {
      const captureException = sinon.stub(sentry, 'captureException');
      sinon.stub(manager.knexMigrator, 'isDatabaseOK').rejects(new Error('connect ECONNREFUSED'));

      await assert.rejects(manager.getState(), {
        code: 'DATABASE_ERROR',
        message: 'connect ECONNREFUSED',
      });
      sinon.assert.calledOnceWithMatch(captureException, { code: 'DATABASE_ERROR' });
    });
  });
});
