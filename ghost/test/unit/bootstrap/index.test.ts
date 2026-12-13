import assert from 'node:assert/strict';
import path from 'node:path';
import { boot, composition } from '../../../bootstrap';
import { provideAdapterManager } from '../../../bootstrap/adapters';
import { startBetterAuth } from '../../../bootstrap/better-auth';
import { provideConfig } from '../../../bootstrap/config';
import { provideLogger } from '../../../bootstrap/logging';
import { provideMetrics } from '../../../bootstrap/metrics';
import { providePrometheusClient } from '../../../bootstrap/prometheus';
import { startShared } from '../../../bootstrap/shared';

const legacyBootPath = require.resolve(path.resolve(__dirname, '../../../core/boot'));

describe('bootstrap boot()', function () {
  let previous: NodeJS.Module | undefined;
  let calls: unknown[][];
  let result: () => Promise<unknown>;

  beforeEach(function () {
    previous = require.cache[legacyBootPath];
    calls = [];
    require.cache[legacyBootPath] = {
      exports: (...args: unknown[]) => {
        calls.push(args);
        return result();
      },
    } as NodeJS.Module;
  });

  afterEach(function () {
    if (previous) {
      require.cache[legacyBootPath] = previous;
    } else {
      delete require.cache[legacyBootPath];
    }
  });

  it('passes its options and its composition to the legacy boot and returns what it returns', async function () {
    const rootApp = { name: 'root app' };
    result = async () => rootApp;
    const options = { backend: false, frontend: true, server: false };

    assert.equal(await boot(options), rootApp);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], [{ ...options, composition }]);
    assert.deepEqual(composition, {
      provideConfig,
      provideLogger,
      provideMetrics,
      provideAdapterManager,
      providePrometheusClient,
      startShared,
      startBetterAuth,
    });
    // Bootstrap leaves its caller's options alone.
    assert.deepEqual(options, { backend: false, frontend: true, server: false });
  });

  it('rejects with the legacy boot error unchanged', async function () {
    const error = new Error('boot failed');
    result = async () => {
      throw error;
    };

    await assert.rejects(boot(), (thrown) => thrown === error);
  });
});
