import assert from 'node:assert/strict';
import sinon from 'sinon';
import { startShared } from '../../../bootstrap/shared';
import { provideLogger } from '../../../bootstrap/logging';
import { getLimitService } from '../../../core/legacy-registry/limits';

const configUtils = require('../../utils/config-utils');

describe('Bootstrap shared phase', function () {
  afterEach(async function () {
    sinon.restore();
    await configUtils.restore();
    await startShared();
  });

  it('returns one limit service, the one Core reads through the registry, on every start', async function () {
    // The test setup started the shared phase and registered it, as boot does.
    const { limits } = await startShared();

    assert.equal(typeof limits.isLimited, 'function');
    assert.equal((await startShared()).limits, limits);
    assert.equal(getLimitService(), limits);
  });

  it('loads the host limits from Ghost config again on each start', async function () {
    configUtils.set({ hostSettings: { limits: { staff: { max: 1 } } } });
    const { limits } = await startShared();
    assert.equal(limits.isLimited('staff'), true);

    configUtils.set({ hostSettings: { limits: {} } });
    await startShared();
    assert.equal(limits.isLimited('staff'), false);
  });

  it('warns with the logger bootstrap composed', async function () {
    const warn = sinon.stub(provideLogger(), 'warn');
    configUtils.set({ hostSettings: { limits: { emails: { maxPeriodic: 1 } } } });

    await startShared();

    // The limit service's rejection, alongside the reports of the configuration that caused it.
    assert.equal(warn.getCalls().filter((call) => call.args[0] instanceof Error).length, 1);
  });
});
