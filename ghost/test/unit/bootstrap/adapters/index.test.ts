import assert from 'node:assert/strict';

// Both required, as the code that looks adapters up requires them.
const { provideAdapterManager } = require('../../../../bootstrap/adapters');
const compatibilityManager = require('../../../../core/server/services/adapter-manager').default;

describe('bootstrap adapter composition', function () {
  afterEach(function () {
    provideAdapterManager().clearCache();
  });

  it("gives boot and Core's compatibility path one manager and one cache", function () {
    const manager = provideAdapterManager();

    assert.equal(provideAdapterManager(), manager);
    assert.equal(compatibilityManager, manager);
    assert.equal(compatibilityManager.getAdapter('upgrade'), manager.getAdapter('upgrade'));
  });
});
