import assert from 'node:assert/strict';

// Both required, as the code that looks adapters up requires them.
const { provideAdapterManager } = require('../../../../bootstrap/adapters');
const registeredManager =
  require('../../../../core/legacy-registry/adapter-manager').getAdapterManager();

describe('bootstrap adapter composition', function () {
  afterEach(function () {
    provideAdapterManager().clearCache();
  });

  it('gives boot and the legacy registry one manager and one cache', function () {
    const manager = provideAdapterManager();

    assert.equal(provideAdapterManager(), manager);
    assert.equal(registeredManager, manager);
    assert.equal(registeredManager.getAdapter('upgrade'), manager.getAdapter('upgrade'));
  });
});
