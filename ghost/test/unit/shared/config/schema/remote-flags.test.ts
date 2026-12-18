import assert from 'node:assert/strict';
import { remoteFlags } from '../../../../../core/shared/config/schema/remote-flags';

describe('remoteFlags', function () {
  it('accepts the shipped defaults', function () {
    const defaults = { enabled: false, url: null, pollInterval: null };

    assert.deepEqual(remoteFlags.parse(defaults), defaults);
  });

  it('leaves url and pollInterval to the service, as 6.x does', function () {
    const value = { enabled: true, url: 'not-a-url', pollInterval: 1 };

    assert.deepEqual(remoteFlags.parse(value), value);
  });

  it('rejects a non-number pollInterval', function () {
    assert.equal(
      remoteFlags.safeParse({ enabled: true, url: null, pollInterval: '5m' }).success,
      false,
    );
  });

  it('reports an unknown key under test', function () {
    assert.equal(remoteFlags.safeParse({ enabled: true, enable: true }).success, false);
  });
});
