import assert from 'node:assert/strict';
import sinon from 'sinon';
import upgrades from '../../../../../core/server/services/upgrades';
import { UpgradeService } from '../../../../../core/server/services/upgrades/upgrade-service';
import { createLoggingFake } from '../../../../utils/logging-utils';

const adapterManager =
  require('../../../../../core/legacy-registry/adapter-manager').getAdapterManager();

describe('Upgrades service root', function () {
  const sandbox = sinon.createSandbox();
  // The root is initialized once for the file, so every test passes the same logger. A
  // sinon.restore() would reset its stubs too, so only the sandbox is restored.
  const logging = createLoggingFake();

  afterEach(function () {
    sandbox.restore();
    logging.error.resetHistory();
    adapterManager.clearCache();
  });

  it('constructs one service backed by the configured adapter', async function () {
    await upgrades.init({ adapterManager, logging });
    const service = upgrades.service;
    await upgrades.init({ adapterManager, logging });

    assert.ok(service instanceof UpgradeService);
    assert.equal(upgrades.service, service);
    assert.deepEqual(await service.getStatus(), { supported: false, reason: 'not-configured' });
  });

  it('logs an adapter failure through the logger boot passes', async function () {
    await upgrades.init({ adapterManager, logging });
    sandbox
      .stub(adapterManager, 'getAdapter')
      .withArgs('upgrade')
      .returns({ getStatus: sinon.stub().rejects(new Error('Host failed')) });

    assert.deepEqual(await upgrades.service.getStatus(), {
      supported: true,
      availability: 'unavailable',
      manual: [],
      oneClick: [],
    });
    sinon.assert.calledOnceWithMatch(logging.error, {
      message: 'The upgrade adapter failed during getStatus.',
    });
  });
});
