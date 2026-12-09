import assert from 'node:assert/strict';
import { constants } from 'node:os';
import { createRequire } from 'node:module';
import { getSystemErrorMap } from 'node:util';
import * as Sentry from '@sentry/node';
import * as errors from '@tryghost/errors';
import errorHandler from '@tryghost/mw-error-handler';
import type { Knex } from 'knex';
import sinon from 'sinon';
import configUtils from '../../utils/config-utils';

const localRequire = createRequire(__filename);

type SentryTestEvent = {
  tags: Record<string, string | number | null>;
  exception?: {
    values?: Array<{
      value?: string | null;
      type?: string | null;
    }>;
  };
  contexts?: Record<string, Record<string, unknown>>;
};

type SentryTestHint = {
  originalException?: unknown;
};

type SentryTestTransaction = {
  transaction: string;
};

type SentryModule = {
  requestHandler: { name: string };
  errorHandler: { name: string };
  captureException: { name: string };
  captureMessage: { name: string };
  beforeSend: (event: SentryTestEvent, hint: SentryTestHint) => SentryTestEvent | null;
  beforeSendTransaction: (event: SentryTestTransaction) => SentryTestTransaction | null;
};

const fakeDSN = 'https://aaabbbccc000111222333444555667@sentry.io/1234567';
let sentry: SentryModule;
let initSpy: sinon.SinonSpy;

// These tests deliberately bust core/shared/sentry out of the require cache and
// re-require it under different configs. Under the unit suite's shared module
// registry (isolate: false) that swaps the singleton other already-loaded
// modules hold a reference to, so callers like the theme-upload reporter end up
// invoking a different sentry instance than a co-scheduled test stubbed. Snapshot
// the original cached module and put it back after each test so the registry is
// left exactly as we found it.
const sentryModulePath = localRequire.resolve('../../../core/shared/sentry');
const originalSentryModule = localRequire.cache[sentryModulePath];

describe('sentry', function () {
  afterEach(async function () {
    await configUtils.restore();
    sinon.restore();
    if (originalSentryModule) {
      localRequire.cache[sentryModulePath] = originalSentryModule;
    } else {
      delete localRequire.cache[sentryModulePath];
    }
  });

  describe('No sentry config', function () {
    beforeEach(function () {
      delete localRequire.cache[localRequire.resolve('../../../core/shared/sentry')];
      sentry = localRequire('../../../core/shared/sentry');
    });

    it('returns expected function signature', function () {
      assert.equal(sentry.requestHandler.name, 'expressNoop', 'Should return noop');
      assert.equal(sentry.errorHandler.name, 'expressNoop', 'Should return noop');
      assert.equal(sentry.captureException.name, 'noop', 'Should return noop');
      assert.equal(sentry.captureMessage.name, 'noop', 'Should return noop');
    });
  });

  describe('With sentry config', function () {
    beforeEach(function () {
      configUtils.set({ sentry: { disabled: false, dsn: fakeDSN } });
      delete localRequire.cache[localRequire.resolve('../../../core/shared/sentry')];

      initSpy = sinon.spy(Sentry, 'init');

      sentry = localRequire('../../../core/shared/sentry');
    });

    it('returns expected function signature', function () {
      assert.equal(sentry.requestHandler.name, 'sentryRequestMiddleware', 'Should return sentry');
      assert.equal(sentry.errorHandler.name, 'sentryErrorMiddleware', 'Should return sentry');
      assert.equal(sentry.captureException.name, 'captureException', 'Should return sentry');
    });

    it('initialises sentry correctly', function () {
      const initArgs = initSpy.getCall(0).args;

      assert.equal(initArgs[0].dsn, fakeDSN, 'shoudl be our fake dsn');
      assert.match(initArgs[0].release, /ghost@\d+\.\d+\.\d+/, 'should be a valid version');
      assert.equal(initArgs[0].environment, 'testing', 'should be the testing env');
      assert.ok(initArgs[0].hasOwnProperty('beforeSend'), 'should have a beforeSend function');
    });

    it('initialises sentry with the correct environment', function () {
      const env = 'staging';

      configUtils.set({
        PRO_ENV: env,
      });

      delete localRequire.cache[localRequire.resolve('../../../core/shared/sentry')];
      localRequire('../../../core/shared/sentry');

      const initArgs = initSpy.getCall(1).args;

      assert.equal(initArgs[0].environment, env, 'should be the correct env');
    });

    describe('runtime scope', function () {
      const originalConfigDescriptor = Object.getOwnPropertyDescriptor(process, 'config')!;

      const initWithProcessConfig = function (value: unknown) {
        Object.defineProperty(process, 'config', { ...originalConfigDescriptor, value });
        try {
          delete localRequire.cache[sentryModulePath];
          localRequire('../../../core/shared/sentry');
        } finally {
          Object.defineProperty(process, 'config', originalConfigDescriptor);
        }
        return initSpy.lastCall.args[0].initialScope;
      };

      it('tags pointer-compressed (caged) Node', function () {
        const scope = initWithProcessConfig({
          variables: { v8_enable_pointer_compression: 1, v8_enable_sandbox: 1 },
        });

        assert.equal(scope.tags['node.pointer_compression'], true);
        assert.equal(scope.contexts.v8.pointer_compression, true);
        assert.equal(scope.contexts.v8.sandbox, true);
        assert.equal(typeof scope.contexts.v8.heap_size_limit, 'number');
      });

      it('tags standard Node', function () {
        const scope = initWithProcessConfig({
          variables: { v8_enable_pointer_compression: 0, v8_enable_sandbox: 0 },
        });

        assert.equal(scope.tags['node.pointer_compression'], false);
        assert.equal(scope.contexts.v8.pointer_compression, false);
        assert.equal(scope.contexts.v8.sandbox, false);
      });

      it('tolerates a missing process.config', function () {
        const scope = initWithProcessConfig(undefined);

        assert.equal(scope.tags['node.pointer_compression'], false);
        assert.equal(scope.contexts.v8.sandbox, false);
      });
    });
  });

  describe('beforeSend', function () {
    beforeEach(function () {
      configUtils.set({ sentry: { disabled: false, dsn: fakeDSN } });
      delete localRequire.cache[localRequire.resolve('../../../core/shared/sentry')];

      sentry = localRequire('../../../core/shared/sentry');
    });

    it('returns the event', function () {
      sinon.stub(errors.utils, 'isGhostError').returns(false);
      const beforeSend = sentry.beforeSend;
      const event = { tags: {} };
      const hint = {};

      const result = beforeSend(event, hint);

      assert.deepEqual(result, event);
    });

    it('returns the event, even if an exception is thrown internally', function () {
      // Trigger an internal exception
      sinon.stub(errors.utils, 'isGhostError').throws(new Error('test'));
      const beforeSend = sentry.beforeSend;
      const event = { tags: {} };
      const hint = {};

      const result = beforeSend(event, hint);

      assert.deepEqual(result, event);
    });

    it('drops a Ghost error whose status isn’t 500', function () {
      const exception = new errors.ValidationError({ message: 'Value is too long' });

      assert.equal(sentry.beforeSend({ tags: {} }, { originalException: exception }), null);
    });

    it('returns a Ghost error whatever its status when it’s tagged as owned by Ghost', function () {
      const exception = new errors.ValidationError({ message: 'Value is too long' });

      const result = sentry.beforeSend(
        { tags: { reason: 'unclassified', owner: 'ghost' } },
        { originalException: exception },
      );

      assert.deepEqual(result, {
        tags: {
          reason: 'unclassified',
          owner: 'ghost',
          type: 'ValidationError',
          code: null,
          id: exception.id,
          status_code: 422,
        },
      });
    });

    it('sets sql context for mysql2 errors', function () {
      sinon.stub(errors.utils, 'isGhostError').returns(true);
      const beforeSend = sentry.beforeSend;
      const event = {
        tags: {},
        exception: {
          values: [
            {
              value: 'test',
              type: 'test',
            },
          ],
        },
      };
      const exception = {
        sql: 'SELECT * FROM test',
        errno: 123,
        sqlErrorCode: 456,
        sqlMessage: 'test message',
        sqlState: 'test state',
        code: 'UNEXPECTED_ERROR',
        errorType: 'InternalServerError',
        id: 'a1b2c3d4e5f6',
        statusCode: 500,
      };
      const hint = {
        originalException: exception,
      };

      const result = beforeSend(event, hint);

      const expected = {
        tags: {
          type: 'InternalServerError',
          code: 'UNEXPECTED_ERROR',
          id: 'a1b2c3d4e5f6',
          status_code: 500,
        },
        exception: {
          values: [
            {
              value: 'test message',
              type: 'SQL Error 123: 456',
            },
          ],
        },
        contexts: {
          mysql: {
            errno: 123,
            code: 456,
            sql: 'SELECT * FROM test',
            message: 'test message',
            state: 'test state',
          },
        },
      };

      assert.deepEqual(result, expected);
    });

    describe('database errors without a query', function () {
      const mysqlError = function (code: string, message: string) {
        const error = Object.assign(new Error(message), { code, fatal: true });
        error.stack = `Error: ${message}\n    at Socket.<anonymous> (/home/ghost/node_modules/.pnpm/mysql2@3.24.6/node_modules/mysql2/lib/base/connection.js:169:31)`;
        return error;
      };
      const send = (exception: unknown) =>
        sentry.beforeSend(
          { tags: {}, exception: { values: [{ type: 'InternalServerError', value: 'generic' }] } },
          { originalException: exception },
        ) as SentryTestEvent & { fingerprint?: string[] };

      it('names a dropped connection by its code, however Ghost wrapped it', function () {
        const raw = send(
          mysqlError(
            'PROTOCOL_CONNECTION_LOST',
            'Connection lost: The server closed the connection.',
          ),
        );

        // How the shared error handler wraps a mysql2 error it is passed
        const handled = mysqlError(
          'PROTOCOL_CONNECTION_LOST',
          'Connection lost: The server closed the connection.',
        );
        Object.assign(handled, { sqlErrorCode: handled.code });
        const wrapped = send(
          new errors.InternalServerError({
            err: handled,
            message: 'An unexpected error occurred, please try again.',
            code: 'UNEXPECTED_ERROR',
          }),
        );

        for (const event of [raw, wrapped]) {
          assert.deepEqual(event.exception?.values?.[0], {
            type: 'Database error',
            value: 'PROTOCOL_CONNECTION_LOST',
          });
          assert.deepEqual(event.fingerprint, ['database-error', 'PROTOCOL_CONNECTION_LOST']);
          assert.equal(event.tags.db_error_code, 'PROTOCOL_CONNECTION_LOST');
        }
        assert.equal(wrapped.tags.status_code, 500);
      });

      it('names a connection timeout wrapped without a code of its own', function () {
        const event = send(
          new errors.InternalServerError({ err: mysqlError('ETIMEDOUT', 'connect ETIMEDOUT') }),
        );

        assert.deepEqual(event.fingerprint, ['database-error', 'ETIMEDOUT']);
        assert.equal(event.exception?.values?.[0].value, 'ETIMEDOUT');
      });

      it('names a refused connection mysql2 passed on with only socket frames', function () {
        const refused = Object.assign(new Error('connect ECONNREFUSED 10.0.0.5:3306'), {
          code: 'ECONNREFUSED',
          errno: -constants.errno.ECONNREFUSED,
          syscall: 'connect',
          fatal: true,
        });
        refused.stack =
          'Error: connect ECONNREFUSED 10.0.0.5:3306\n    at TCPConnectWrap.afterConnect [as oncomplete] (node:net:1611:16)';
        let handled: unknown;
        errorHandler.prepareError(refused, {}, { statusCode: 200 }, (err: unknown) => {
          handled = err;
        });

        const event = send(handled);

        assert.deepEqual(event.fingerprint, ['database-error', 'ECONNREFUSED']);
      });

      // Socket and DNS errors as mysql2 forwards them: marked fatal, with only
      // Node's own frames in their stack
      const socketError = <T extends Error>(error: T, props: Record<string, unknown>) => {
        Object.assign(error, props, { fatal: true });
        error.stack = `${error.name}: ${error.message}\n    at internalConnectMultiple (node:net:1139:18)`;
        return error;
      };
      const throughErrorHandler = (error: Error) => {
        let handled: unknown;
        errorHandler.prepareError(error, {}, { statusCode: 200 }, (err: unknown) => {
          handled = err;
        });
        return handled;
      };

      it('names a refused connection to every address of a host the same, raw or wrapped', function () {
        const refusal = (address: string) =>
          Object.assign(new Error(`connect ECONNREFUSED ${address}:3306`), {
            code: 'ECONNREFUSED',
            errno: -constants.errno.ECONNREFUSED,
            syscall: 'connect',
          });
        // Node's AggregateError takes its code from the first error, and has no errno
        const makeError = () =>
          socketError(new AggregateError([refusal('::1'), refusal('127.0.0.1')]), {
            code: 'ECONNREFUSED',
          });

        for (const exception of [makeError(), throughErrorHandler(makeError())]) {
          // Sentry puts linked child errors first and the primary exception last.
          const children = [
            { type: 'Error', value: 'connect ECONNREFUSED 127.0.0.1:3306' },
            { type: 'Error', value: 'connect ECONNREFUSED ::1:3306' },
          ];
          const event = sentry.beforeSend(
            {
              tags: {},
              exception: {
                values: [
                  ...structuredClone(children),
                  { type: 'InternalServerError', value: 'generic' },
                ],
              },
            },
            { originalException: exception },
          ) as SentryTestEvent & { fingerprint?: string[] };
          assert.deepEqual(event.fingerprint, ['database-error', 'ECONNREFUSED']);
          assert.deepEqual(event.exception?.values?.slice(0, -1), children);
          assert.deepEqual(event.exception?.values?.at(-1), {
            type: 'Database error',
            value: 'ECONNREFUSED',
          });
        }
      });

      it('preserves a database TLS failure after rebuilding the pool during boot', async function () {
        const connectionPath = localRequire.resolve('../../../core/server/data/db/connection');
        const originalConnection = localRequire.cache[connectionPath];
        configUtils.set({ database: { client: 'mysql2', connection: {} } });
        delete localRequire.cache[connectionPath];
        const db: Knex = localRequire(connectionPath);
        try {
          // Settings.populateDefaults rebuilds the pool on every boot.
          await db.destroy();
          await db.initialize();
          const failure = Object.assign(new Error('self-signed certificate in certificate chain'), {
            code: 'HANDSHAKE_SSL_ERROR',
            fatal: true,
          });
          failure.stack =
            'Error: self-signed certificate in certificate chain\n    at TLSSocket.onConnectSecure (node:_tls_wrap:1679:34)';
          sinon.stub(db.client.driver, 'createConnection').throws(failure);

          await assert.rejects(db.raw('select 1'), (error: Error) => {
            assert.equal(error, failure);
            for (const event of [send(error), send(throughErrorHandler(error))]) {
              assert.deepEqual(event.fingerprint, ['database-error', 'HANDSHAKE_SSL_ERROR']);
              assert.equal(event.tags.db_error_code, 'HANDSHAKE_SSL_ERROR');
              assert.deepEqual(event.exception?.values?.at(-1), {
                type: 'Database error',
                value: 'HANDSHAKE_SSL_ERROR',
              });
            }
            return true;
          });
        } finally {
          await db.destroy();
          if (originalConnection) {
            localRequire.cache[connectionPath] = originalConnection;
          } else {
            delete localRequire.cache[connectionPath];
          }
        }
      });

      it('names a failed DNS lookup the same, raw or wrapped', function () {
        const [eaiNoname] = [...getSystemErrorMap()].find(([, [name]]) => name === 'EAI_NONAME')!;
        // Node names it ENOTFOUND, but keeps libuv's errno for EAI_NONAME
        const makeError = () =>
          socketError(new Error('getaddrinfo ENOTFOUND db.internal'), {
            code: 'ENOTFOUND',
            errno: eaiNoname,
            syscall: 'getaddrinfo',
            hostname: 'db.internal',
          });

        for (const event of [send(makeError()), send(throughErrorHandler(makeError()))]) {
          assert.deepEqual(event.fingerprint, ['database-error', 'ENOTFOUND']);
        }
      });

      it('leaves the same code from outside the database alone', function () {
        const stripeTimeout = Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' });

        const event = send(new errors.InternalServerError({ err: stripeTimeout }));

        assert.equal(event.fingerprint, undefined);
        assert.deepEqual(event.exception?.values?.[0], {
          type: 'InternalServerError',
          value: 'generic',
        });
      });
    });
  });

  describe('beforeSendTransaction', function () {
    beforeEach(function () {
      // beforeSendTransaction is only exported when sentry is enabled, so
      // configure a DSN and re-require rather than relying on a previous
      // test having left a configured instance in the require cache.
      configUtils.set({ sentry: { disabled: false, dsn: fakeDSN } });
      delete localRequire.cache[localRequire.resolve('../../../core/shared/sentry')];

      sentry = localRequire('../../../core/shared/sentry');
    });

    it('filters transactions based on an allow list', function () {
      const beforeSendTransaction = sentry.beforeSendTransaction;

      const allowedTransactions = [
        { transaction: 'GET /ghost/api/settings' },
        { transaction: 'PUT /members/api/member' },
        { transaction: 'POST /ghost/api/tiers' },
        { transaction: 'DELETE /members/api/member' },
        { transaction: 'GET /' },
        { transaction: 'GET /:slug/options(edit)?/' },
        { transaction: 'GET /author/:slug' },
        { transaction: 'GET /tag/:slug' },
      ];

      allowedTransactions.forEach((transaction) => {
        assert.equal(beforeSendTransaction(transaction), transaction);
      });

      assert.equal(beforeSendTransaction({ transaction: 'GET /foo/bar' }), null);
      assert.equal(beforeSendTransaction({ transaction: 'Some other transaction' }), null);
    });
  });
});
