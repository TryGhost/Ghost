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

  it('leaves out each invalid limit with one warning, and loads every other one', function () {
    const { limitService, loadLimits, logging, run } = load({
      subscription: { start: 1768435200000 },
      limits: {
        staff: { max: '2' },
        emails: { maxPeriodic: 10 },
        customThemes: { allowlist: 'casper' },
        customIntegrations: { disabled: 'false' },
        limitSocialWeb: { disabled: true },
      },
    });

    assert.doesNotThrow(run);

    assert.deepEqual(loadLimits.firstCall.args[0].limits, {
      staff: { max: 2 },
      customIntegrations: { disabled: false },
      limitSocialWeb: { disabled: true },
    });
    assert.equal(loadLimits.firstCall.args[0].subscription, undefined);
    assert.equal(limitService.isLimited('emails'), false);
    assert.equal(limitService.isLimited('customThemes'), false);
    assert.equal(limitService.isDisabled('customIntegrations'), false);
    assert.equal(limitService.isDisabled('limitSocialWeb'), true);
    assert.deepEqual(loadErrors(logging.warn), []);

    assert.deepEqual(loggedProblems(logging.warn), [
      {
        code: 'count-coerced',
        limitLoaded: true,
        limit: 'staff',
        field: 'max',
        value: { type: 'string', value: '2', length: 1 },
      },
      {
        code: 'start-not-iso',
        limitLoaded: false,
        limit: 'emails',
        field: 'subscription.start',
        value: { type: 'number', value: 1768435200000 },
      },
      {
        code: 'allowlist-refused',
        limitLoaded: false,
        limit: 'customThemes',
        field: 'allowlist',
        value: { type: 'string', value: 'casper', length: 6 },
      },
      {
        code: 'disabled-coerced',
        limitLoaded: true,
        limit: 'customIntegrations',
        field: 'disabled',
        value: { type: 'string', value: 'false', length: 5 },
      },
    ]);
  });

  it('boots without limits, and warns, when the host limits are not an object', function () {
    const { limitService, logging, run } = load({ limits: 'staff' });

    assert.doesNotThrow(run);

    assert.equal(limitService.isLimited('staff'), false);
    assert.deepEqual(problemCodes(logging.warn), ['limits-not-object']);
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
