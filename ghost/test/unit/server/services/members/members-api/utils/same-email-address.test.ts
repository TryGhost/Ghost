import assert from 'node:assert/strict';
import { isSameEmailAddress } from '../../../../../../../core/server/services/members/members-api/utils/same-email-address';

const KELVIN_SIGN = String.fromCodePoint(0x212a);
const SOFT_HYPHEN = String.fromCodePoint(0xad);
const ZERO_WIDTH_SPACE = String.fromCodePoint(0x200b);

describe('isSameEmailAddress', function () {
  it('matches addresses that differ only in ASCII case', function () {
    assert.equal(isSameEmailAddress('jamie@example.com', 'jamie@example.com'), true);
    assert.equal(isSameEmailAddress('jamie@example.com', 'Jamie@Example.COM'), true);
  });

  it('does not match accented or ß spellings', function () {
    assert.equal(isSameEmailAddress('jamie@example.com', 'jámie@example.com'), false);
    assert.equal(isSameEmailAddress('jamie@example.com', 'jamie@exämple.com'), false);
    assert.equal(isSameEmailAddress('boss@example.com', 'boß@example.com'), false);
  });

  it('does not fold non-ASCII letters into ASCII', function () {
    // toLowerCase() turns KELVIN SIGN into `k`
    assert.equal(isSameEmailAddress('kate@example.com', `${KELVIN_SIGN}ate@example.com`), false);
  });

  it('does not ignore invisible characters', function () {
    assert.equal(isSameEmailAddress('jamie@example.com', `jam${SOFT_HYPHEN}ie@example.com`), false);
    assert.equal(
      isSameEmailAddress('jamie@example.com', `jam${ZERO_WIDTH_SPACE}ie@example.com`),
      false,
    );
  });

  it('does not match non-strings', function () {
    assert.equal(isSameEmailAddress(undefined, 'jamie@example.com'), false);
    assert.equal(isSameEmailAddress('jamie@example.com', null), false);
  });
});
