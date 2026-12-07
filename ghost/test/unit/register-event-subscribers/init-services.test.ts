import assert from 'node:assert/strict';
import sinon from 'sinon';
import { registerInInitServices } from '../../../core/register-event-subscribers';
import { createInitServicesDeps } from '../../utils/register-event-subscribers';

describe('register-event-subscribers (initServices)', function () {
  afterEach(function () {
    sinon.restore();
  });

  it('accepts the event bus during initServices registration', function () {
    const { deps } = createInitServicesDeps();

    assert.doesNotThrow(() => registerInInitServices(deps));
  });
});
