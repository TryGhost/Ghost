import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import sinon from 'sinon';
import { startBetterAuth } from '../../../bootstrap/better-auth';

const settingsCache = require('../../../core/shared/settings-cache');
const labs = require('../../../core/shared/labs');
const db = require('../../../core/server/data/db');

const rootPath = require.resolve('../../../core/server/auth/better-auth');
const moduleKey = Symbol.for('ghost/bootstrap/better-auth:module');

// The root's first load in a worker brings in Better Auth: hundreds of modules, which tsx
// compiles as they are required. That takes seconds on a cold cache, so it happens here, as the
// file is imported, where no timeout applies. Inside a test it used most of that test's 5s
require('../../../core/server/auth/better-auth/create-auth');

describe('Bootstrap Better Auth', function () {
  /** Forgets the started module, so each test starts a fresh one and none outlives this file */
  function forgetModule() {
    delete (globalThis as { [moduleKey]?: unknown })[moduleKey];
    delete require.cache[rootPath];
  }

  beforeEach(forgetModule);

  afterEach(function () {
    forgetModule();
    sinon.restore();
  });

  function stubSecret(secret = randomBytes(32).toString('hex')) {
    return sinon.stub(settingsCache, 'get').withArgs('admin_session_secret').returns(secret);
  }

  it('fails the start when Better Auth setup fails, and every later start in the thread', async function () {
    // Better Auth rejects an empty secret during its deferred setup
    stubSecret('');

    await assert.rejects(startBetterAuth(), { message: /Empty secret value/ });

    // The module keeps the instance it created, so a valid secret does not help
    sinon.restore();
    stubSecret();
    await assert.rejects(startBetterAuth(), { message: /Empty secret value/ });
  });

  it('returns one instance to overlapping and later starts, even after the module reloads', async function () {
    stubSecret();

    const [first, overlapping] = await Promise.all([startBetterAuth(), startBetterAuth()]);
    // A second copy of the module, as when a source and a compiled copy both load
    delete require.cache[rootPath];
    const later = await startBetterAuth();

    assert.equal(typeof first.handler, 'function');
    assert.equal(overlapping, first);
    assert.equal(later, first);
  });

  /** Starts a fresh instance with the apps flag as given, and returns its plugins' ids */
  async function startWithApps(apps: boolean) {
    stubSecret();
    sinon.stub(labs, 'isSet').withArgs('apps').returns(apps);
    const raw = sinon.spy(db.knex, 'raw');
    const auth = await startBetterAuth();
    return { plugins: auth.options.plugins?.map((plugin) => plugin.id) ?? [], raw };
  }

  it('registers the provider and jwt plugins with the apps flag on, without reading the database', async function () {
    const { plugins, raw } = await startWithApps(true);

    assert.ok(plugins.includes('oauth-provider'));
    assert.ok(plugins.includes('jwt'));
    sinon.assert.notCalled(raw);
  });

  it("doesn't register them with the apps flag off", async function () {
    const { plugins } = await startWithApps(false);

    assert.ok(!plugins.includes('oauth-provider'));
    assert.ok(!plugins.includes('jwt'));
  });
});
