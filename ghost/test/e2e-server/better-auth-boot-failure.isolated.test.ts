import assert from 'node:assert/strict';
import sinon from 'sinon';
import { getBetterAuth } from '../../core/legacy-registry/better-auth';

const { startGhost, configUtils } = require('../utils/e2e-framework');
const db = require('../../core/server/data/db');
const logging = require('@tryghost/logging');
const settingsCache = require('../../core/shared/settings-cache');
const sentry = require('../../core/shared/sentry');

const isSQLite = ['sqlite3', 'better-sqlite3'].includes(db.knex.client.config.client);

// Its own file: a thread keeps the first Better Auth instance it builds, so a failed setup
// can only be shown in a process that has not built one
describe('Better Auth boot failure', function () {
  const sandbox = sinon.createSandbox();

  afterAll(async function () {
    sandbox.restore();
    await configUtils.restore();
  });

  // Better Auth needs MySQL
  it.skipIf(isSQLite)(
    'fails boot when Better Auth setup fails, registering nothing',
    async function () {
      configUtils.set('sentry:disabled', true);
      configUtils.set('auth:engine', 'better-auth');
      configUtils.set('createInDevelopmentTables', false);
      sandbox.stub(sentry, 'captureException');
      sandbox.stub(sentry, 'captureMessage');
      const logError = sandbox.stub(logging, 'error');
      sandbox.stub(console, 'error');
      const exit = sandbox.stub(process, 'exit');
      // Better Auth rejects an empty secret during its deferred setup, which boot awaits
      sandbox.stub(settingsCache, 'get').callThrough().withArgs('admin_session_secret').returns('');

      await startGhost({ backend: true, frontend: false, server: false });

      sinon.assert.calledOnceWithExactly(exit, 2);
      sinon.assert.calledWithMatch(logError, { message: sinon.match(/Empty secret value/) });
      assert.throws(getBetterAuth, { message: /^betterAuth used before boot registered it/ });
    },
  );
});
