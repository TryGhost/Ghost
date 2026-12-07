import assert from 'node:assert/strict';
import sinon from 'sinon';
import { registerInInitCore } from '../../../core/register-event-subscribers';
import { createInitCoreDeps } from '../../utils/register-event-subscribers';

describe('register-event-subscribers (initCore)', function () {
  afterEach(function () {
    sinon.restore();
  });

  it('accepts the event bus during initCore registration', function () {
    const { deps } = createInitCoreDeps();

    assert.doesNotThrow(() => registerInInitCore(deps));
  });
});
