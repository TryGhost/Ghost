import assert from 'node:assert/strict';
import sinon from 'sinon';
import { loadBootFunction } from './harness';

function anything(): unknown {
  const stub: unknown = new Proxy(function () {}, {
    get(_target, key) {
      if (key === 'then') {
        return undefined;
      }
      if (key === Symbol.iterator) {
        return function* () {};
      }
      return key === Symbol.toPrimitive ? () => '' : stub;
    },
    apply: () => stub,
    construct: () => stub as object,
  });
  return stub;
}

describe('Boot event bus wiring', function () {
  it('initializes shared/event-bus with logger and afterCommit before initCore and passes it to subscriber registration', async function () {
    const loggedErrors: unknown[] = [];
    const logger = {
      info: sinon.stub(),
      warn: sinon.stub(),
      error: sinon.stub().callsFake((err: unknown) => {
        loggedErrors.push(err);
      }),
    };
    const afterCommit = sinon.stub();
    const busInstance = { register: sinon.stub(), emit: sinon.stub() };
    const eventBusInit = sinon.stub().returns(busInstance);
    const registerInInitCore = sinon.stub();
    const lastSeenAtUpdater = { handleMemberComment: sinon.stub() };
    const membersApi = { members: {}, handleEmailSuppressed: sinon.stub() };
    const registerInInitServices = sinon.stub();
    class MockActionLog {}
    const recordSegmentHistory = sinon.stub();
    const recordSegmentChanges = sinon.stub().returns(recordSegmentHistory);

    const config = {
      get: (key: string) => {
        if (key === 'prometheus:enabled') {
          return false;
        }
        return {};
      },
      getSubdir: () => '',
      getSiteUrl: () => 'http://localhost:2368',
    };

    const bootGhost = loadBootFunction(
      'bootGhost',
      {
        '@tryghost/version': {},
        './shared/config': config,
        '@tryghost/metrics': { metric() {}, flush: async () => {} },
        './shared/flush': { flushLogsAndMetrics: async () => {} },
        './shared/sentry': { initQueryTracing() {} },
        './shared/event-bus': { init: eventBusInit },
        './server/lib/after-commit': { afterCommit },
        './register-event-subscribers': { registerInInitCore, registerInInitServices },
        './server/lib/action-log/action-log': { ActionLog: MockActionLog },
        './server/lib/action-log/segments': { recordSegmentChanges },
        './server/services/members-events': { init: async () => {}, lastSeenAtUpdater },
        './server/services/members': {
          init: async () => {},
          api: membersApi,
          handleImportJob() {},
        },
        './server/notify': { notifyServerReady() {} },
        'node:assert/strict': assert,
      },
      {
        fallback: () => anything(),
        globals: {
          process: {
            env: { NODE_ENV: 'testing' },
            on() {},
            exit(code: number) {
              assert.fail(
                `bootGhost called process.exit(${code}): ${String(loggedErrors[0] ?? 'unknown')}`,
              );
            },
          },
        },
      },
    );

    await bootGhost({
      backend: false,
      frontend: false,
      server: false,
      composition: {
        provideLogger: () => logger,
        provideAdapterManager: () => anything(),
        startShared: async () => ({}),
        startBetterAuth: async () => anything(),
      },
    });

    assert.deepEqual(loggedErrors, []);
    sinon.assert.calledOnceWithExactly(eventBusInit, {
      logger: sinon.match.same(logger),
      afterCommit: sinon.match.same(afterCommit),
    });
    sinon.assert.callOrder(eventBusInit, registerInInitCore, registerInInitServices);
    sinon.assert.calledOnceWithExactly(registerInInitCore, {
      eventBus: sinon.match.same(busInstance),
      recordSegmentChanges: sinon.match.same(recordSegmentHistory),
    });
    sinon.assert.calledOnceWithExactly(registerInInitServices, {
      eventBus: sinon.match.same(busInstance),
      lastSeenAtUpdater: sinon.match.same(lastSeenAtUpdater),
      membersApi: sinon.match.same(membersApi),
    });
  });
});
