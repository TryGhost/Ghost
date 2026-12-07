import assert from 'node:assert/strict';
import sinon from 'sinon';
import errors from '@tryghost/errors';
import { HOST_LIMIT_CONFIG_WARNING, LimitService } from '@tryghost/limit-service';
import { limits } from '../../../../shared/limits';
import { loadHostLimits } from '../../../../shared/limits/load-host-limits';
import { createLoggingFake } from '../../../utils/logging-utils';

// Reads `a:b:c` keys from nested host settings, as Ghost's config does.
function fakeConfig(settings: Record<string, unknown>) {
  return {
    get(key: string) {
      return key
        .split(':')
        .reduce<any>((value, part) => (value === undefined ? undefined : value[part]), settings);
    },
  };
}

const db = { knex: { name: 'database' } } as any;

/** The host limit configuration problems logged, as logged. */
function loggedProblems(warn: sinon.SinonStub): any[] {
  return warn
    .getCalls()
    .flatMap((call) =>
      call.args[1] === HOST_LIMIT_CONFIG_WARNING ? [call.args[0].hostLimitConfig] : [],
    );
}

/** The host limit configuration problems logged, by code. */
function problemCodes(warn: sinon.SinonStub): string[] {
  return loggedProblems(warn).map((problem) => problem.code);
}

/** The errors the limit service rejected a limit with, which are logged as they are. */
function loadErrors(warn: sinon.SinonStub): Error[] {
  return warn.getCalls().flatMap((call) => (call.args[0] instanceof Error ? [call.args[0]] : []));
}

function load(hostSettings: Record<string, unknown> = {}) {
  const limitService = new LimitService();
  const loadLimits = sinon.spy(limitService, 'loadLimits');
  const logging = createLoggingFake();
  const dependencies = { config: fakeConfig({ hostSettings }), db, logging };
  return {
    limitService,
    loadLimits,
    logging,
    run: () => loadHostLimits(limitService, dependencies),
  };
}

describe('Limits module', function () {
  // The test setup may already have started the module; start it here with
  // this test's dependencies.
  beforeEach(async function () {
    await limits.stop();
  });

  afterEach(async function () {
    await limits.stop();
  });

  it('starts with the host limits loaded into one limit service, and reloads them on each start', async function () {
    const hostSettings: Record<string, unknown> = { limits: { staff: { max: 1 } } };
    const dependencies = { config: fakeConfig({ hostSettings }), db, logging: createLoggingFake() };

    const limitService = await limits.start(dependencies);
    assert.ok(limitService instanceof LimitService);
    assert.equal(limitService.isLimited('staff'), true);

    hostSettings.limits = {};
    await limits.stop();
    assert.equal(await limits.start(dependencies), limitService);
    assert.equal(limitService.isLimited('staff'), false);
  });
});

describe('Loading host limits', function () {
  it('loads the host limits with the database and Ghost errors', function () {
    const { limitService, loadLimits, run } = load({
      limits: { staff: { max: 2, error: 'Upgrade to add staff' } },
    });

    run();

    assert.equal(limitService.isLimited('staff'), true);
    const options = loadLimits.firstCall.args[0];
    assert.equal(options.db, db);
    assert.equal(options.errors, errors);
    assert.deepEqual(options.limits, { staff: { max: 2, error: 'Upgrade to add staff' } });
    assert.equal(options.subscription, undefined);
  });

  it('loads no limits for a host that configures none', function () {
    const { limitService, loadLimits, run } = load();

    run();

    assert.deepEqual(loadLimits.firstCall.args[0].limits, {});
    assert.equal(limitService.isLimited('staff'), false);
  });

  it('reads the subscription start and bills monthly', function () {
    const { limitService, loadLimits, run } = load({
      subscription: { start: '2026-01-15T00:00:00.000Z' },
      limits: { emails: { maxPeriodic: 10 } },
    });

    run();

    assert.deepEqual(loadLimits.firstCall.args[0].subscription, {
      startDate: '2026-01-15T00:00:00.000Z',
      interval: 'month',
    });
    assert.equal(limitService.isLimited('emails'), true);
  });

  it('loads a subscription start that is not a string, as the limit service did with the raw value', function () {
    const start = 1768435200000;
    const { limitService, loadLimits, logging, run } = load({
      subscription: { start },
      limits: { emails: { maxPeriodic: 10 }, staff: { max: 1 } },
    });

    run();

    assert.equal(loadLimits.firstCall.args[0].subscription?.startDate, '1768435200000');
    // Not an ISO 8601 start, which is reported, but the limits load as before.
    assert.deepEqual(loadErrors(logging.warn), []);
    assert.deepEqual(problemCodes(logging.warn), ['start-not-iso']);
    assert.equal(limitService.isLimited('emails'), true);
    assert.equal(limitService.isLimited('staff'), true);

    // A truthy start whose text is empty, or that has none, is still a start,
    // so no limit is skipped and loading does not throw.
    for (const truthy of [[], { toString: null }]) {
      const empty = load({
        subscription: { start: truthy },
        limits: { emails: { maxPeriodic: 10 }, staff: { max: 1 } },
      });
      empty.run();
      assert.deepEqual(loadErrors(empty.logging.warn), []);
      assert.deepEqual(problemCodes(empty.logging.warn), ['start-not-iso']);
      assert.equal(empty.limitService.isLimited('emails'), true);
      assert.equal(empty.limitService.isLimited('staff'), true);
    }

    // A falsy start is still no start, so the periodic limit is rejected.
    const falsy = load({ subscription: { start: 0 }, limits: { emails: { maxPeriodic: 10 } } });
    falsy.run();
    assert.equal(loadErrors(falsy.logging.warn).length, 1);
    assert.equal(falsy.limitService.isLimited('emails'), false);
  });

  it('only uses the billing URL as the help link when billing is explicitly enabled', function () {
    for (const enabled of [undefined, false, 'true', true]) {
      const { loadLimits, run } = load({
        billing: { enabled, url: 'https://billing.example.com' },
      });
      run();
      assert.equal(
        loadLimits.firstCall.args[0].helpLink,
        enabled === true ? 'https://billing.example.com' : 'https://ghost.org/help/',
        `billing enabled: ${String(enabled)}`,
      );
    }

    // A missing, empty or non-string URL falls back to the help link.
    for (const url of [undefined, '', 12345]) {
      const { loadLimits, run } = load({ billing: { enabled: true, url } });
      run();
      assert.equal(
        loadLimits.firstCall.args[0].helpLink,
        'https://ghost.org/help/',
        `billing url: ${String(url)}`,
      );
    }
  });

  it('warns and carries on when the host limits are configured incorrectly', function () {
    // A periodic limit needs a subscription, so the limit service rejects this one.
    const { limitService, logging, run } = load({ limits: { emails: { maxPeriodic: 10 } } });

    assert.doesNotThrow(run);

    const [loadError] = loadErrors(logging.warn);
    assert.equal(loadErrors(logging.warn).length, 1);
    assert.ok(loadError instanceof errors.IncorrectUsageError);
    assert.equal(limitService.isLimited('emails'), false);
  });

  it('warns when the subscription has no start date', function () {
    const { limitService, loadLimits, logging, run } = load({
      subscription: {},
      limits: { emails: { maxPeriodic: 10 } },
    });

    assert.doesNotThrow(run);

    assert.equal(loadLimits.firstCall.args[0].subscription?.interval, 'month');
    assert.equal(loadErrors(logging.warn).length, 1);
    assert.match(loadErrors(logging.warn)[0]!.message, /without a start date/);
    assert.equal(limitService.isLimited('emails'), false);
  });

  it('logs each limit outside the accepted configuration, and the limits loading stopped before', function () {
    const { limitService, logging, run } = load({
      limits: {
        staff: { max: '2' },
        emails: { maxPeriodic: 10 },
        customIntegrations: { disabled: 'false' },
      },
    });

    assert.doesNotThrow(run);

    // The limits apply as the host set them: staff is enforced, and loading
    // stops at emails, which has no subscription.
    assert.equal(limitService.isLimited('staff'), true);
    assert.equal(limitService.isLimited('customIntegrations'), false);
    assert.equal(loadErrors(logging.warn).length, 1);

    assert.deepEqual(loggedProblems(logging.warn), [
      {
        code: 'count-coerced',
        question: 1,
        limit: 'staff',
        field: 'max',
        value: { type: 'string', value: '2', length: 1 },
      },
      { code: 'periodic-without-subscription', question: 6, limit: 'emails' },
      {
        code: 'disabled-coerced',
        question: 2,
        limit: 'customIntegrations',
        field: 'disabled',
        value: { type: 'string', value: 'false', length: 5 },
      },
      { code: 'limits-not-loaded', question: 7, limits: ['emails', 'customIntegrations'] },
    ]);
  });

  it('logs nothing for limits inside the accepted configuration', function () {
    const { logging, run } = load({
      subscription: { start: '2026-01-15T00:00:00.000Z' },
      limits: {
        staff: { max: 2, error: 'Upgrade to add staff' },
        emails: { maxPeriodic: 10 },
        customThemes: { allowlist: ['casper'] },
        customIntegrations: { disabled: true },
      },
    });

    run();

    sinon.assert.notCalled(logging.warn);
  });

  it('throws any other failure without warning', function () {
    const { limitService, loadLimits, logging, run } = load();
    loadLimits.restore();
    const failure = new errors.InternalServerError({ message: 'Something went wrong' });
    sinon.stub(limitService, 'loadLimits').throws(failure);

    assert.throws(run, (error) => error === failure);
    sinon.assert.notCalled(logging.warn);
  });
});
