import assert from 'node:assert/strict';
import errors from '@tryghost/errors';
import sinon from 'sinon';
import { loadBootFunction } from './harness';

// Step 0 ends the process on failure; this stops the boot at that point.
class Exited extends Error {}

function createBoot(steps: string[]) {
  const config = { name: 'config' };
  const exit = sinon.stub().throws(new Exited());
  const consoleError = sinon.stub();
  const bootGhost = loadBootFunction(
    'bootGhost',
    { '@tryghost/version': {}, '@tryghost/errors': errors },
    {
      fallback(name) {
        if (name === './shared/config') {
          steps.push('config');
          return config;
        }
        if (name === '@tryghost/metrics' || name === './shared/flush') {
          return {};
        }
        throw new Error(`Step 0 should not load ${name} after logging failed`);
      },
      globals: { process: { exit, on() {} }, console: { error: consoleError }, Date },
    },
  );
  return { bootGhost, exit, consoleError };
}

describe('Boot step 0 logging', function () {
  it('composes logging after config, and on failure reports it on the console and exits', async function () {
    const failure = new Error('Something loaded @tryghost/logging before boot provided the logger');
    const steps: string[] = [];
    const { bootGhost, exit, consoleError } = createBoot(steps);

    await assert.rejects(
      bootGhost({
        provideLogger() {
          steps.push('logging');
          throw failure;
        },
      }),
      Exited,
    );

    assert.deepEqual(steps, ['config', 'logging']);
    sinon.assert.calledOnceWithExactly(consoleError, failure);
    sinon.assert.calledOnceWithExactly(exit, 1);
  });

  it('exits when the caller passes no logging composition', async function () {
    const { bootGhost, exit, consoleError } = createBoot([]);

    await assert.rejects(bootGhost({}), Exited);

    assert.match(String(consoleError.firstCall.args[0]), /needs a provideLogger option/);
    sinon.assert.calledOnceWithExactly(exit, 1);
  });

  it('exits when the caller passes no adapter composition', async function () {
    const steps: string[] = [];
    const { bootGhost, exit, consoleError } = createBoot(steps);

    await assert.rejects(
      bootGhost({
        provideLogger() {
          steps.push('logging');
          return {};
        },
      }),
      Exited,
    );

    assert.deepEqual(steps, ['config', 'logging']);
    assert.match(String(consoleError.firstCall.args[0]), /needs a provideAdapterManager option/);
    sinon.assert.calledOnceWithExactly(exit, 1);
  });
});
