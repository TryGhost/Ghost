import assert from 'node:assert/strict';
import { updateCheck } from '../../../../../core/shared/config/schema/update-check';

describe('updateCheck', function () {
  it('accepts the shipped defaults', function () {
    const defaults = { enabled: true, url: 'https://updates.ghost.org', forceUpdate: false };

    assert.deepEqual(updateCheck.parse(defaults), defaults);
  });

  it('accepts any string url, as 6.x does', function () {
    assert.equal(updateCheck.parse({ enabled: false, url: '', forceUpdate: false }).url, '');
  });

  it('rejects a non-boolean enabled', function () {
    assert.equal(
      updateCheck.safeParse({ enabled: 'no', url: '', forceUpdate: false }).success,
      false,
    );
  });

  it('reports an unknown key under test', function () {
    const result = updateCheck.safeParse({
      enabled: true,
      enable: false,
      url: '',
      forceUpdate: false,
    });

    assert.equal(result.success, false);
  });
});
