import assert from 'node:assert/strict';
import { privacy } from '../../../../../core/shared/config/schema/privacy';

describe('privacy', function () {
  it('accepts false, the shipped default', function () {
    assert.equal(privacy.parse(false), false);
  });

  it('accepts an object naming only some flags, as the testing config does', function () {
    const testing = { useTinfoil: true, useStructuredData: true };

    assert.deepEqual(privacy.parse(testing), testing);
  });

  it('rejects true, which isPrivacyDisabled has never read as a block', function () {
    assert.equal(privacy.safeParse(true).success, false);
  });

  it('rejects a flag that is not a boolean', function () {
    assert.equal(privacy.safeParse({ useGravatar: 'false' }).success, false);
  });

  it('reports a flag nothing reads any more under test', function () {
    assert.equal(privacy.safeParse({ useUpdateCheck: false }).success, false);
  });
});
