import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import errorHandler from '@tryghost/mw-error-handler';
import type { Knex } from 'knex';
import sinon from 'sinon';
import configUtils from '../../../../utils/config-utils';

const localRequire = createRequire(__filename);
const connectionPath = localRequire.resolve('../../../../../core/server/data/db/connection');

describe('database connection', function () {
  const originalConnection = localRequire.cache[connectionPath];

  afterEach(async function () {
    sinon.restore();
    await configUtils.restore();
    if (originalConnection) {
      localRequire.cache[connectionPath] = originalConnection;
    } else {
      delete localRequire.cache[connectionPath];
    }
  });

  it('keeps a failed connection code after boot rebuilds the pool and the error handler wraps it', async function () {
    configUtils.set({ database: { client: 'mysql2', connection: {} } });
    delete localRequire.cache[connectionPath];
    const db: Knex = localRequire(connectionPath);
    try {
      // Settings initialization destroys and recreates the pool on every boot
      await db.destroy();
      await db.initialize();

      // A TLS failure has only Node frames in its stack and no errno, so the
      // error handler's generic wrapper would otherwise keep no driver code
      const failure = Object.assign(new Error('self-signed certificate in certificate chain'), {
        code: 'HANDSHAKE_SSL_ERROR',
        fatal: true,
      });
      failure.stack =
        'Error: self-signed certificate in certificate chain\n    at TLSSocket.onConnectSecure (node:_tls_wrap:1679:34)';
      sinon.stub(db.client.driver, 'createConnection').throws(failure);

      const error = await db.raw('select 1').then(
        () => assert.fail('Expected the connection to fail'),
        (err: unknown) => err,
      );
      let handled: { code?: unknown; sqlErrorCode?: unknown } | undefined;
      errorHandler.prepareError(error as Error, {}, { statusCode: 200 }, (err: unknown) => {
        handled = err as typeof handled;
      });

      assert.equal(error, failure);
      assert.equal(handled?.code, 'UNEXPECTED_ERROR');
      assert.equal(handled?.sqlErrorCode, 'HANDSHAKE_SSL_ERROR');
    } finally {
      await db.destroy();
    }
  });
});
