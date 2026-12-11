import assert from 'node:assert/strict';
import sinon from 'sinon';
import { loadBootFunction } from './harness';

// Step 0 ends the process on failure; this stops the boot at that point.
class Exited extends Error {}

function createBoot(steps: string[], modules: Record<string, unknown> = {}) {
  const config = { name: 'config' };
  const exit = sinon.stub().throws(new Exited());
  const consoleError = sinon.stub();
  const loadedBoot = loadBootFunction(
    'bootGhost',
    // As boot.js requires it: with `utils`, which its failure handling reads.
    { '@tryghost/version': {}, '@tryghost/errors': require('@tryghost/errors'), ...modules },
    {
      fallback(name) {
        if (name === './shared/flush') {
          return { flushLogsAndMetrics: async () => {} };
        }
        // Anything else ends the boot, so a test sees what step 0 did before it.
        steps.push(name);
        throw new Error(`Step 0 should not load ${name}`);
      },
      globals: { process: { exit, on() {} }, console: { error: consoleError }, Date },
    },
  );
  // Every composition provides config first, as bootstrap's does.
  const bootGhost = ({ composition }: { composition?: Record<string, unknown> }) =>
    loadedBoot({
      composition: composition && {
        provideConfig() {
          steps.push('config');
          return config;
        },
        ...composition,
      },
    });
  return { bootGhost, exit, consoleError };
}

describe('Boot step 0: config, logging, metrics and site dependencies', function () {
  it('composes logging after config, and on failure reports it on the console and exits', async function () {
    const failure = new Error('Something loaded @tryghost/logging before boot provided the logger');
    const steps: string[] = [];
    const { bootGhost, exit, consoleError } = createBoot(steps);

    await assert.rejects(
      bootGhost({
        composition: {
          provideLogger() {
            steps.push('logging');
            throw failure;
          },
        },
      }),
      Exited,
    );

    assert.deepEqual(steps, ['config', 'logging']);
    sinon.assert.calledOnceWithExactly(consoleError, failure);
    sinon.assert.calledOnceWithExactly(exit, 1);
  });

  it('exits when the caller passes no composition', async function () {
    const { bootGhost, exit, consoleError } = createBoot([]);

    await assert.rejects(bootGhost({}), Exited);

    assert.match(String(consoleError.firstCall.args[0]), /needs a composition option/);
    sinon.assert.calledOnceWithExactly(exit, 1);
  });

  it('composes metrics straight after logging, and on failure reports it on the console and exits', async function () {
    const failure = new Error('Something loaded @tryghost/metrics before boot provided metrics');
    const steps: string[] = [];
    const { bootGhost, exit, consoleError } = createBoot(steps);

    await assert.rejects(
      bootGhost({
        composition: {
          provideLogger() {
            steps.push('logging');
            return { error() {} };
          },
          provideMetrics() {
            steps.push('metrics');
            throw failure;
          },
        },
      }),
      Exited,
    );

    assert.deepEqual(steps, ['config', 'logging', 'metrics']);
    sinon.assert.calledOnceWithExactly(consoleError, failure);
    sinon.assert.calledOnceWithExactly(exit, 1);
  });

  it('builds the adapter manager after metrics and registers it in the registry before anything else loads', async function () {
    const steps: string[] = [];
    const adapterManager = { name: 'adapter manager' };
    const registerAdapterManager = sinon.spy((_manager: unknown) => {
      steps.push('register');
    });
    const { bootGhost, exit } = createBoot(steps, {
      './legacy-registry': { registerAdapterManager },
    });

    await assert.rejects(
      bootGhost({
        composition: {
          provideLogger() {
            steps.push('logging');
            return { error() {} };
          },
          provideMetrics() {
            steps.push('metrics');
            return { metric() {} };
          },
          provideAdapterManager() {
            steps.push('adapters');
            return adapterManager;
          },
        },
      }),
      Exited,
    );

    // Step 1 loads Sentry first; the boot stops there.
    assert.deepEqual(steps, [
      'config',
      'logging',
      'metrics',
      'adapters',
      'register',
      './shared/sentry',
    ]);
    sinon.assert.calledOnceWithExactly(registerAdapterManager, adapterManager);
    sinon.assert.calledOnceWithExactly(exit, 2);
  });
});
