import { strict as assert } from 'node:assert';

import { describe, it } from 'vitest';

import ghostErrors from '@tryghost/errors';

import errors from './fixtures/errors.ts';

import config from '../src/config.ts';
import { hostLimitsSchema, parseHostLimits, type HostLimitProblem } from '../src/host-config.ts';
import { LimitService } from '../src/limit-service.ts';
import type { Db, ErrorsModule, Subscription } from '../src/types.ts';

// Every expected effect below was measured on main (81f8456432) by loading the same host
// configuration into main's own limit service, before this parse existed. Parsing must not
// change any of them; the only exception is the text of a flag's or an allowlist's
// non-text `error`, pinned in its own test.

/** Unless a test says otherwise, every count query this package runs answers 5. */
const COUNT = 5;
function fakeBuilder(count: number): unknown {
  const rows = Array.from({ length: count }, (_, id) => ({ id }));
  const builder: unknown = new Proxy(
    {},
    {
      get(_target, property) {
        if (property === 'then') {
          return (resolve: (value: unknown) => unknown) => Promise.resolve(rows).then(resolve);
        }
        if (property === 'first') {
          return () => Promise.resolve({ count, users: count, invites: 0 });
        }
        return () => builder;
      },
    },
  );
  return builder;
}
function dbCounting(count: number) {
  return { knex: () => fakeBuilder(count) } as unknown as Db;
}

const SUBSCRIPTION: Subscription = { startDate: '2026-11-15T00:00:00.000Z', interval: 'month' };

function load(hostLimits: unknown, subscription?: Subscription, errorsModule: ErrorsModule = errors, count = COUNT) {
  const parsed = parseHostLimits(hostLimits, { subscription });
  const service = new LimitService();
  let loadError: string | undefined;
  try {
    service.loadLimits({ limits: parsed.limits, subscription, db: dbCounting(count), errors: errorsModule });
  } catch (error) {
    loadError = error instanceof Error ? error.message : String(error);
  }
  return { service, ...parsed, loadError };
}

/** The length a caller such as the theme installer reads off an allowlist. */
function lengthOf(value: unknown): unknown {
  return typeof value === 'string' || Array.isArray(value) ? value.length : undefined;
}

function codes(problems: HostLimitProblem[]): string[] {
  return problems.map(({ code }) => code);
}

/** What adding one more does: true when it is refused, and the limit the refusal reports. */
async function addOne(service: LimitService, name: string, options = {}) {
  try {
    await service.errorIfWouldGoOverLimit(name, options);
    return { refused: false };
  } catch (error) {
    assert.ok(error instanceof errors.HostLimitError, `expected a HostLimitError, got ${String(error)}`);
    return { refused: true, limit: (error as { errorDetails?: { limit?: unknown } }).errorDetails?.limit };
  }
}

describe('The host configuration the service accepts', function () {
  it('names every limit the package supports, and nothing else', function () {
    assert.deepEqual(Object.keys(hostLimitsSchema.shape).sort(), Object.keys(config).sort());
  });

  it('accepts well-formed limits of each kind', function () {
    const result = hostLimitsSchema.safeParse({
      staff: { max: 5, error: 'Upgrade' },
      members: { max: '1000' },
      emails: { maxPeriodic: 10, error: null },
      customThemes: { allowlist: ['casper'] },
      customIntegrations: { disabled: 'false' },
      limitAnalytics: {},
    });
    assert.equal(result.success, true);
  });

  it('refuses values outside the rules', function () {
    for (const limits of [
      { staff: { max: 'two' } },
      { staff: { max: -1 } },
      { staff: { max: 5, maxPeriodic: 5 } },
      { emails: { max: 5 } },
      { customIntegrations: { max: 5 } },
      { customIntegrations: { disabled: 'no' } },
      { customThemes: { allowlist: 'casper' } },
      { limitAnalytics: { allowlist: ['casper'] } },
      { staff: { max: 5, error: 7 } },
    ]) {
      assert.equal(hostLimitsSchema.safeParse(limits).success, false, JSON.stringify(limits));
    }
  });
});

describe('The schema and the reports', function () {
  // The schema and the parse state which kinds each limit may be separately; the rules
  // for a value, such as a count, are one schema both use. The parse must report every
  // configuration the schema refuses, so the second pull request can enforce the schema
  // with what the logs showed. A few reports cover what the schema does not see: how a name is spelled,
  // the subscription, a host's count query or formatter, and what failed to load.
  const outsideTheSchema = new Set([
    'limit-name-respelled',
    'periodic-without-subscription',
    'start-not-iso',
    'count-override',
    'limits-not-loaded',
  ]);
  const accepted = new Set(['count-coerced', 'disabled-coerced']);

  const values = (field: string, list: unknown[]) => list.map((value) => ({ [field]: value }));
  const counts = [5, 0, '2', ' 10 ', 'two', '', null, false, true, -1, 5.5, '1e1', '0x10', [10], {}];
  const disabled = [true, false, null, 'true', 'false', 0, '', 1, 'no'];
  const allowlists = [['casper'], ['Casper'], [], null, {}, 5, 'casper', [1, 'casper'], [''], { 0: 'casper', length: 1 }];
  const errorsText = ['Upgrade', null, '', 7, ['x'], [], {}, true];
  const limits: unknown[] = [
    ...['staff', 'members', 'uploads', 'inviteEmails'].flatMap((name) =>
      [...values('max', counts), ...values('maxPeriodic', counts)].map((limit) => ({ [name]: limit })),
    ),
    ...values('maxPeriodic', counts).map((limit) => ({ emails: limit })),
    ...values('max', counts).map((limit) => ({ emails: limit })),
    ...['customIntegrations', 'limitAnalytics', 'publicSiteAccess', 'customThemes', 'emails'].flatMap((name) =>
      [...values('disabled', disabled), ...values('max', [5]), ...values('allowlist', [['casper']])].map(
        (limit) => ({ [name]: limit }),
      ),
    ),
    ...values('allowlist', allowlists).map((limit) => ({ customThemes: limit })),
    ...values('error', errorsText).flatMap((limit) => [
      { staff: { max: 5, ...limit } },
      { customIntegrations: { disabled: true, ...limit } },
      { customThemes: { allowlist: ['casper'], ...limit } },
    ]),
    { staff: 5 },
    { staff: true },
    { staff: '5' },
    { staff: null },
    { staff: [] },
    { staff: {} },
    { staff: { max: 5, maxPeriodic: 3 } },
    { staff: { max: 2, allowlist: ['a'] } },
    { staff: { maxPeriodic: 3, allowlist: ['a'] } },
    { staff: { max: 5, disabled: true } },
    { staff: { max: 5, foo: 1 } },
    { subdirectory: { disabled: true } },
    'x',
    5,
    [{ staff: { max: 2 } }],
  ];

  it('accepts a configuration exactly when the parse reports no refusal', function () {
    for (const hostLimits of limits) {
      const refusals = parseHostLimits(hostLimits, { subscription: SUBSCRIPTION }).problems.filter(
        ({ code }) => !accepted.has(code) && !outsideTheSchema.has(code),
      );
      assert.equal(
        hostLimitsSchema.safeParse(hostLimits).success,
        refusals.length === 0,
        `${JSON.stringify(hostLimits)}: ${JSON.stringify(refusals)}`,
      );
    }
  });
});

describe('Parsing host limits', function () {
  describe('the four cases in PLA-703', function () {
    it('enforces a max of "2" as 2, reports it as written, and warns it is coerced', async function () {
      const { service, problems } = load({ staff: { max: '2' } });
      assert.deepEqual(await addOne(service, 'staff'), { refused: true, limit: '2' });
      assert.equal(await service.checkIsOverLimit('staff'), true);
      assert.deepEqual(problems, [
        { code: 'count-coerced', question: 1, limit: 'staff', field: 'max', value: { type: 'string', value: '2', length: 1 } },
      ]);
    });

    it('disables a flag set to "false", and warns it is coerced', async function () {
      const { service, problems } = load({ customIntegrations: { disabled: 'false' } });
      assert.equal(service.isDisabled('customIntegrations'), true);
      assert.deepEqual(await addOne(service, 'customIntegrations'), { refused: true, limit: undefined });
      assert.deepEqual(problems, [
        {
          code: 'disabled-coerced',
          question: 2,
          limit: 'customIntegrations',
          field: 'disabled',
          value: { type: 'string', value: 'false', length: 5 },
        },
      ]);
    });

    it('loads a limit that is not an object as an empty flag, and warns', async function () {
      const { service, problems } = load({ staff: 5 });
      assert.equal(service.isLimited('staff'), true);
      assert.equal(service.isDisabled('staff'), false);
      assert.deepEqual(await addOne(service, 'staff'), { refused: false });
      assert.deepEqual(problems, [{ code: 'limit-not-object', limit: 'staff', value: { type: 'number', value: 5 } }]);
    });

    it('never blocks on a max of "two", and warns it would be refused', async function () {
      const { service, problems } = load({ staff: { max: 'two' } });
      assert.equal(service.isLimited('staff'), true);
      assert.deepEqual(await addOne(service, 'staff'), { refused: false });
      assert.deepEqual(codes(problems), ['count-refused']);
    });
  });

  describe('counted limits', function () {
    // [max, the whole number it is enforced as (null: never blocks), warning]
    // Each was measured on main at counts 0, 1, 4, 5, 9, 10, 15, 16, 20 and 1000; the counts
    // below sit on both sides of every number here, so a value enforced as 10 or 16 cannot
    // pass as one that never blocks.
    const cases: [unknown, number | null, string | undefined][] = [
      [5, 5, undefined],
      [10, 10, undefined],
      [0, 0, undefined],
      ['2', 2, 'count-coerced'],
      ['10', 10, 'count-coerced'],
      [' 10 ', 10, 'count-coerced'],
      ['0', 0, 'count-coerced'],
      ['two', null, 'count-refused'],
      ['5MB', null, 'count-refused'],
      [{}, null, 'count-refused'],
      [[1, 2], null, 'count-refused'],
      [[10], 10, 'count-refused'],
      [['5'], 5, 'count-refused'],
      ['1e1', 10, 'count-refused'],
      ['0x10', 16, 'count-refused'],
      ['', 0, 'count-refused'],
      [null, 0, 'count-refused'],
      [false, 0, 'count-refused'],
      [[], 0, 'count-refused'],
      [true, 1, 'count-refused'],
      [-1, -1, 'count-refused'],
      ['-1', -1, 'count-refused'],
      [5.5, 5.5, 'count-refused'],
      ['5.5', 5.5, 'count-refused'],
    ];
    const counts = [0, 1, 5, 10, 16, 20];

    for (const [field, name, subscription] of [
      ['max', 'staff', undefined],
      ['maxPeriodic', 'emails', SUBSCRIPTION],
    ] as const) {
      for (const [value, enforcedAs, warning] of cases) {
        it(`${name} ${field} ${JSON.stringify(value)}`, async function () {
          for (const count of counts) {
            const label = `at a count of ${count}`;
            const { service, problems } = load({ [name]: { [field]: value } }, subscription, errors, count);
            const added = await addOne(service, name);
            const refused = enforcedAs !== null && count + 1 > enforcedAs;
            assert.equal(added.refused, refused, label);
            if (refused) {
              assert.deepEqual(added.limit, value, label);
            }
            assert.equal(await service.checkIsOverLimit(name), enforcedAs !== null && count > enforcedAs, label);
            assert.deepEqual(codes(problems), warning ? [warning] : [], label);
            if (warning) {
              assert.equal(problems[0]?.question, 1);
              assert.equal(problems[0]?.field, field);
            }
          }
        });
      }
    }

    it('reads every counted limit the same way', async function () {
      for (const name of ['members', 'newsletters', 'limitAutomations', 'allStaff']) {
        const { service, problems } = load({ [name]: { max: '2' } });
        assert.deepEqual(await addOne(service, name), { refused: true, limit: '2' }, name);
        assert.deepEqual(codes(problems), ['count-coerced'], name);
      }
    });

    it('compares an upload with a max as text', async function () {
      for (const [max, refused, warning] of [
        [5000000, true, []],
        ['5000000', true, ['count-coerced']],
        [[5000000], true, ['count-refused']],
        ['5e6', true, ['count-refused']],
        ['5MB', false, ['count-refused']],
      ] as const) {
        const { service, problems } = load({ uploads: { max } });
        const check = service.errorIfIsOverLimit('uploads', { currentCount: 5000001 });
        if (refused) {
          await assert.rejects(check, errors.HostLimitError);
        } else {
          await check;
        }
        await service.errorIfIsOverLimit('uploads', { currentCount: 5000000 });
        assert.deepEqual(codes(problems), warning);
      }
    });

    it('formats a max written as text', async function () {
      const { service } = load({ staff: { max: '2', error: '{{max}} / {{count}}' } });
      await assert.rejects(service.errorIfWouldGoOverLimit('staff'), { message: '2 / 5' });

      // A max that is neither text nor a number formats as the number it converts to.
      for (const [max, message] of [
        [true, 'max 0.000001MB'],
        [[10], 'max 0.00001MB'],
        [false, 'max 0MB'],
      ] as const) {
        const { service: other } = load({ uploads: { max, error: 'max {{max}}' } });
        await assert.rejects(other.errorIfIsOverLimit('uploads', { currentCount: 50000000 }), { message });
      }

      const uploads = load({ uploads: { max: '2000000', error: 'max {{max}}' } });
      await assert.rejects(uploads.service.errorIfIsOverLimit('uploads', { currentCount: 3000000 }), {
        message: 'max 2MB',
      });
    });

    it('reads a periodic max the same way', async function () {
      for (const [maxPeriodic, refused, warning] of [
        [10, false, []],
        [5, true, []],
        ['2', true, ['count-coerced']],
        ['two', false, ['count-refused']],
        [null, true, ['count-refused']],
      ] as const) {
        const { service, problems } = load({ emails: { maxPeriodic } }, SUBSCRIPTION);
        const added = await addOne(service, 'emails', { addedCount: 1 });
        assert.equal(added.refused, refused, String(maxPeriodic));
        if (refused) {
          assert.deepEqual(added.limit, maxPeriodic);
        }
        assert.deepEqual(codes(problems), warning, String(maxPeriodic));
      }
    });
  });

  describe('shape and kind', function () {
    it('loads any entry that is not an object as an empty flag', async function () {
      for (const value of [5, true, '5', null, []]) {
        const { service, problems } = load({ staff: value });
        assert.equal(service.isLimited('staff'), true);
        assert.equal(service.isDisabled('staff'), false);
        assert.deepEqual(await addOne(service, 'staff'), { refused: false });
        assert.deepEqual(codes(problems), ['limit-not-object'], JSON.stringify(value));
      }
    });

    it('loads a limit with no fields as a flag, without a warning', async function () {
      const { service, problems } = load({ staff: {} });
      assert.equal(service.isDisabled('staff'), false);
      assert.deepEqual(await addOne(service, 'staff'), { refused: false });
      assert.deepEqual(problems, []);
    });

    it('builds the first kind it finds when there are several, and warns', async function () {
      const allowlist = load({ staff: { max: '2', allowlist: ['a'] } });
      assert.equal(allowlist.service.isLimited('staff'), true);
      await assert.rejects(allowlist.service.checkWouldGoOverLimit('staff'), {
        message: 'Attempted to check an allowlist limit without a value',
      });
      assert.deepEqual(codes(allowlist.problems), ['kind-conflict', 'count-coerced', 'kind-not-supported']);
      assert.deepEqual(allowlist.problems[0], {
        code: 'kind-conflict',
        question: 4,
        limit: 'staff',
        limits: ['allowlist', 'max'],
      });

      const max = load({ staff: { max: 5, maxPeriodic: 3 } }, SUBSCRIPTION);
      assert.deepEqual(await addOne(max.service, 'staff'), { refused: true, limit: 5 });
      assert.deepEqual(codes(max.problems), ['kind-conflict']);
    });

    it('applies a periodic max on a limit that counts without a period, without a warning', async function () {
      const { service, problems } = load({ staff: { maxPeriodic: 5 } }, SUBSCRIPTION);
      assert.equal(service.limits.staff?.constructor.name, 'MaxPeriodicLimit');
      assert.deepEqual(await addOne(service, 'staff'), { refused: true, limit: 5 });
      assert.equal(await service.checkIsOverLimit('staff'), false);
      assert.deepEqual(problems, []);

      const unsubscribed = load({ staff: { maxPeriodic: 5 } });
      assert.equal(unsubscribed.loadError, 'Attempted to setup a periodic max limit without a subscription');
      assert.equal(unsubscribed.service.isLimited('staff'), false);
      assert.deepEqual(codes(unsubscribed.problems), ['periodic-without-subscription']);
    });

    it('ignores disabled next to a max, without a warning', async function () {
      const { service, problems } = load({ staff: { max: 5, disabled: true } });
      assert.throws(() => service.isDisabled('staff'), /does not support .isDisabled\(\)/);
      assert.deepEqual(await addOne(service, 'staff'), { refused: true, limit: 5 });
      assert.deepEqual(problems, []);
    });

    it('rejects a max on a limit with nothing to count, and stops loading there', function () {
      for (const name of [
        'customIntegrations',
        'limitStripeConnect',
        'limitAnalytics',
        'limitSocialWeb',
        'limitCustomFields',
        'publicSiteAccess',
        'customThemes',
      ]) {
        const { service, problems, loadError } = load({ [name]: { max: 5 } });
        assert.equal(loadError, 'Attempted to setup a max limit without a current count query');
        assert.equal(service.isLimited(name), false);
        assert.deepEqual(problems, [{ code: 'kind-not-supported', limit: name, field: 'max' }]);
      }

      const periodic = load({ publicSiteAccess: { maxPeriodic: 1 } }, SUBSCRIPTION);
      assert.equal(periodic.loadError, 'Attempted to setup a periodic max limit without a current count query');
      assert.deepEqual(codes(periodic.problems), ['kind-not-supported']);
    });

    it('loads an allowlist on a limit that has none, which breaks its callers, and warns', function () {
      const { service, problems } = load({ limitAnalytics: { allowlist: ['a'] } });
      assert.equal(service.isLimited('limitAnalytics'), true);
      assert.throws(() => service.isDisabled('limitAnalytics'), /does not support .isDisabled\(\)/);
      assert.deepEqual(problems, [{ code: 'kind-not-supported', limit: 'limitAnalytics', field: 'allowlist' }]);
    });

    it('loads emails with a plain max, and warns', function () {
      const { service, problems } = load({ emails: { max: 10 } }, SUBSCRIPTION);
      assert.equal(service.isLimited('emails'), true);
      assert.equal(service.limits.emails?.constructor.name, 'MaxLimit');
      assert.deepEqual(problems, [{ code: 'emails-max', question: 6, limit: 'emails', field: 'max' }]);
    });

    it('applies disabled on a counted limit as a flag, without a warning', async function () {
      const staff = load({ staff: { disabled: true } });
      assert.deepEqual(await addOne(staff.service, 'staff'), { refused: true, limit: undefined });
      assert.deepEqual(staff.problems, []);

      const members = load({ members: { disabled: true } });
      await members.service.errorIfIsOverLimit('members');
      assert.deepEqual(members.problems, []);
    });
  });

  describe('flags', function () {
    // [disabled, isDisabled, warning]
    const cases: [unknown, boolean, string | undefined][] = [
      [true, true, undefined],
      [false, false, undefined],
      [null, false, undefined],
      ['true', true, 'disabled-coerced'],
      ['false', true, 'disabled-coerced'],
      [0, false, 'disabled-refused'],
      ['', false, 'disabled-refused'],
      [1, true, 'disabled-refused'],
      ['no', true, 'disabled-refused'],
      ['yes', true, 'disabled-refused'],
    ];

    for (const [disabled, isDisabled, warning] of cases) {
      it(`disabled ${JSON.stringify(disabled)}`, async function () {
        const { service, problems } = load({ customIntegrations: { disabled } });
        assert.equal(service.isDisabled('customIntegrations'), isDisabled);
        assert.equal((await addOne(service, 'customIntegrations')).refused, isDisabled);
        assert.deepEqual(codes(problems), warning ? [warning] : []);
        if (warning) {
          assert.equal(problems[0]?.question, 2);
        }
      });
    }

    it('leaves a flag without disabled enabled, without a warning', function () {
      const { service, problems } = load({ limitSocialWeb: {} });
      assert.equal(service.isDisabled('limitSocialWeb'), false);
      assert.deepEqual(problems, []);
    });
  });

  describe('allowlists', function () {
    // [allowlist, which of casper, cas and other are allowed, warning]
    const cases: [unknown, [boolean, boolean, boolean], string[]][] = [
      [['casper'], [true, false, false], []],
      [['casper', 'source'], [true, false, false], []],
      [['Casper'], [false, false, false], []],
      ['casper', [true, true, false], ['allowlist-refused']],
      ['casper,source', [true, true, false], ['allowlist-refused']],
      [[1, 'casper'], [true, false, false], ['allowlist-refused']],
      [[''], [false, false, false], ['allowlist-refused']],
    ];

    for (const [allowlist, allowed, warning] of cases) {
      it(`allowlist ${JSON.stringify(allowlist)}`, async function () {
        const { service, problems } = load({ customThemes: { allowlist } });
        for (const [index, value] of ['casper', 'cas', 'other'].entries()) {
          assert.equal(await service.checkWouldGoOverLimit('customThemes', { value }), !allowed[index], value);
        }
        assert.deepEqual(codes(problems), warning);
      });
    }

    it('keeps an allowlist written as text, whose length the theme installer reads', function () {
      const { service } = load({ customThemes: { allowlist: 'casper' } });
      const limit = service.limits.customThemes;
      assert.ok(limit && 'allowlist' in limit);
      assert.equal(limit.allowlist, 'casper');
      assert.equal(lengthOf(limit.allowlist), 6);
    });

    it('rejects an empty or missing allowlist, and stops loading there', function () {
      for (const allowlist of [[], null, {}, 5, true]) {
        const { service, problems, loadError } = load({ customThemes: { allowlist } });
        assert.equal(loadError, 'Attempted to setup an allowlist limit without an allowlist');
        assert.equal(service.isLimited('customThemes'), false);
        assert.deepEqual(codes(problems), ['allowlist-refused']);
      }
    });

    it('fails every check of an array-like allowlist, and warns', async function () {
      const { service, problems } = load({ customThemes: { allowlist: { 0: 'casper', length: 1 } } });
      await assert.rejects(service.checkWouldGoOverLimit('customThemes', { value: 'casper' }), {
        name: 'TypeError',
        message: 'this.allowlist.includes is not a function',
      });
      assert.deepEqual(problems, [
        { code: 'allowlist-refused', question: 3, limit: 'customThemes', field: 'allowlist', value: { type: 'object' } },
      ]);
    });

    it('asks an allowlist object its own includes, and warns', async function () {
      const allowlist = { length: 1, includes: (value: string) => value === 'casper' };
      const { service, problems } = load({ customThemes: { allowlist } });
      assert.equal(await service.checkWouldGoOverLimit('customThemes', { value: 'casper' }), false);
      assert.equal(await service.checkWouldGoOverLimit('customThemes', { value: 'other' }), true);
      assert.deepEqual(codes(problems), ['allowlist-refused']);
    });

    it('cannot answer the sweep of every limit, as before', async function () {
      const { service } = load({ customThemes: { allowlist: ['casper'] } });
      await assert.rejects(service.checkIfAnyOverLimit(), {
        message: 'Attempted to check an allowlist limit without a value',
      });
    });
  });

  describe('periodic limits and the subscription', function () {
    it('loads a periodic limit with an ISO 8601 start, without a warning', function () {
      for (const startDate of ['2026-11-15T00:00:00.000Z', '2026-11-15', '2027-02-01T00:00:00.000Z']) {
        const { service, problems } = load({ emails: { maxPeriodic: 10 } }, { startDate, interval: 'month' });
        assert.equal(service.isLimited('emails'), true, startDate);
        assert.deepEqual(problems, [], startDate);
      }
    });

    it('rejects a periodic limit without a subscription or a start, and warns', function () {
      for (const subscription of [undefined, { startDate: '', interval: 'month' as const }]) {
        const { service, problems, loadError } = load({ inviteEmails: { maxPeriodic: 5 } }, subscription);
        assert.match(String(loadError), /without a (subscription|start date)/);
        assert.equal(service.isLimited('inviteEmails'), false);
        assert.deepEqual(problems, [{ code: 'periodic-without-subscription', question: 6, limit: 'inviteEmails' }]);
      }
    });

    it('loads a periodic limit whose start is not ISO 8601, and warns', async function () {
      for (const startDate of ['not a date', '15/11/2026', '1763164800000']) {
        const { service, problems } = load({ emails: { maxPeriodic: 10 } }, { startDate, interval: 'month' });
        assert.equal(service.isLimited('emails'), true);
        assert.deepEqual(await addOne(service, 'emails', { addedCount: 1 }), { refused: false });
        assert.deepEqual(problems, [
          {
            code: 'start-not-iso',
            question: 6,
            limit: 'emails',
            field: 'subscription.start',
            value: { type: 'string', value: startDate, length: startDate.length },
          },
        ]);
      }
    });

    it('ignores an interval or a start written on the limit, without a warning', function () {
      const { service, problems } = load({ emails: { maxPeriodic: 10, interval: 'year', startDate: 'x' } }, SUBSCRIPTION);
      const limit = service.limits.emails;
      assert.ok(limit && 'interval' in limit && 'startDate' in limit);
      assert.equal(limit.interval, 'month');
      assert.equal(limit.startDate, SUBSCRIPTION.startDate);
      assert.deepEqual(problems, []);
    });
  });

  describe('names', function () {
    it('ignores a name it does not know, without a warning', async function () {
      const { service, problems, names } = load({ subdirectory: { disabled: true }, staff: { max: 2 } });
      assert.equal(service.isLimited('subdirectory'), false);
      assert.deepEqual(await addOne(service, 'staff'), { refused: true, limit: 2 });
      assert.deepEqual(problems, []);
      assert.deepEqual(names, ['staff']);
    });

    it('loads a known name spelled another way without its settings, and warns', async function () {
      const respelled = load({ Staff: { max: 2 } });
      assert.equal(respelled.service.isDisabled('staff'), false);
      assert.deepEqual(await addOne(respelled.service, 'staff'), { refused: false });
      assert.deepEqual(respelled.problems, [{ code: 'limit-name-respelled', question: 5, limit: 'staff', key: 'Staff' }]);

      for (const key of ['custom_integrations', 'CustomIntegrations']) {
        const { service, problems } = load({ [key]: { disabled: true } });
        assert.equal(service.isDisabled('customIntegrations'), false);
        assert.deepEqual(codes(problems), ['limit-name-respelled']);
      }
    });

    it('applies the exact name when both spellings are set, in either order', async function () {
      for (const limits of [
        { staff: { max: 2 }, Staff: { max: 50 } },
        { Staff: { max: 50 }, staff: { max: 2 } },
      ]) {
        const { service, problems } = load(limits);
        assert.deepEqual(await addOne(service, 'staff'), { refused: true, limit: 2 });
        assert.deepEqual(codes(problems), ['limit-name-respelled']);
      }
    });
  });

  describe('other fields', function () {
    it('uses an error written as text, filling in its variables', async function () {
      const { service, problems } = load({ staff: { max: 5, error: '{{count}} of {{max}} {{name}}' } });
      await assert.rejects(service.errorIfWouldGoOverLimit('staff'), { message: '5 of 5 staff' });
      assert.deepEqual(problems, []);
    });

    it('uses the default message for an empty error, without a warning', async function () {
      for (const error of [null, '']) {
        const { service, problems } = load({ staff: { max: 5, error } });
        await assert.rejects(service.errorIfWouldGoOverLimit('staff'), {
          message: 'This action would exceed the staff limit on your current plan.',
        });
        assert.deepEqual(problems, []);
      }
    });

    // Through Ghost's own errors, which keep a message as they are given it, so a counted
    // limit that passed the error through as it is would fail here.
    it('shows an error that is not text as text on a counted limit, and warns without quoting it', async function () {
      for (const [name, field, subscription] of [
        ['staff', 'max', undefined],
        ['emails', 'maxPeriodic', SUBSCRIPTION],
      ] as const) {
        for (const [error, message] of [
          [7, '7'],
          [['x'], 'x'],
        ] as const) {
          const label = `${name} ${JSON.stringify(error)}`;
          const { service, problems } = load({ [name]: { [field]: 5, error } }, subscription, ghostErrors);
          const caught = await service.errorIfWouldGoOverLimit(name).catch((thrown: unknown) => thrown);
          assert.ok(caught instanceof ghostErrors.HostLimitError, label);
          assert.equal(typeof caught.message, 'string', label);
          assert.equal(caught.message, message, label);
          assert.deepEqual(
            problems,
            [{ code: 'error-not-text', limit: name, field: 'error', value: { type: typeof error === 'number' ? 'number' : 'array' } }],
            label,
          );
        }
      }
    });

    // The one change from main: a flag or an allowlist used a non-text error as the
    // message itself, so the API's error message was the number or the array. These run
    // through Ghost's own errors, which keep a message as they are given it; the test
    // fixture's errors would turn any message into text and hide the difference.
    it('shows an error that is not text as text on a flag and an allowlist, and warns', async function () {
      const flagDefault = 'Your plan does not support custom integrations. Please upgrade to enable custom integrations.';
      const allowlistDefault = 'This action would exceed the custom themes limit on your current plan.';
      // [error, flag message, allowlist message]
      const cases: [unknown, string, string][] = [
        [7, '7', '7'],
        [['x'], 'x', 'x'],
        [true, 'true', 'true'],
        [{}, '[object Object]', '[object Object]'],
        // Empty text leaves the message unset, so Ghost's errors use their own.
        [[], 'The server has encountered an error.', 'The server has encountered an error.'],
        // No text at all: the limit's own message, and the limit still refuses.
        [{ toString: null }, flagDefault, allowlistDefault],
      ];

      for (const [error, flagMessage, allowlistMessage] of cases) {
        const label = String(JSON.stringify(error));
        const flag = load({ customIntegrations: { disabled: true, error } }, undefined, ghostErrors);
        assert.equal(await flag.service.checkWouldGoOverLimit('customIntegrations'), true, label);
        const flagError = await flag.service.errorIfWouldGoOverLimit('customIntegrations').catch((caught: unknown) => caught);
        assert.ok(flagError instanceof ghostErrors.HostLimitError, label);
        assert.equal(typeof flagError.message, 'string', label);
        assert.equal(flagError.message, flagMessage, label);
        assert.deepEqual(codes(flag.problems), ['error-not-text'], label);

        const allowlist = load({ customThemes: { allowlist: ['casper'], error } }, undefined, ghostErrors);
        assert.equal(await allowlist.service.checkWouldGoOverLimit('customThemes', { value: 'other' }), true, label);
        const allowlistError = await allowlist.service
          .errorIfWouldGoOverLimit('customThemes', { value: 'other' })
          .catch((caught: unknown) => caught);
        assert.ok(allowlistError instanceof ghostErrors.HostLimitError, label);
        assert.equal(typeof allowlistError.message, 'string', label);
        assert.equal(allowlistError.message, allowlistMessage, label);
        assert.deepEqual(codes(allowlist.problems), ['error-not-text'], label);
      }
    });

    it('passes a formatter the limit as the host wrote it', async function () {
      const seen: unknown[] = [];
      const formatter = (value: unknown) => {
        seen.push(value);
        return 'f';
      };
      const { service } = load({
        uploads: { max: [2], error: '{{max}}', formatter },
        staff: { max: true, error: '{{max}}', formatter },
      });
      await assert.rejects(service.errorIfIsOverLimit('uploads', { currentCount: 99 }), { message: 'f' });
      await assert.rejects(service.errorIfWouldGoOverLimit('staff'), { message: 'f' });
      assert.deepEqual(seen, [[2], 99, true, 5]);
    });

    it('uses a count query the host wrote in place of Ghost\'s, and warns', async function () {
      const broken = load({ staff: { max: 5, currentCountQuery: 'x' } });
      await assert.rejects(broken.service.checkWouldGoOverLimit('staff'), {
        name: 'TypeError',
        message: 'this.currentCountQueryFn is not a function',
      });
      assert.deepEqual(broken.problems, [
        { code: 'count-override', limit: 'staff', field: 'currentCountQuery', value: { type: 'string' } },
      ]);

      const empty = load({ staff: { max: 2, currentCountQuery: null } });
      assert.equal(empty.loadError, 'Attempted to setup a max limit without a current count query');
      assert.deepEqual(codes(empty.problems), ['count-override']);
    });

    it('calls a count query the host supplied as a function', async function () {
      const { service } = load({ staff: { max: 5, currentCountQuery: () => 1 } });
      assert.deepEqual(await addOne(service, 'staff'), { refused: false });
    });

    it('uses a formatter the host wrote, which cannot format, and warns', async function () {
      const { service, problems } = load({ staff: { max: 2, error: 'x', formatter: 'y' } });
      await assert.rejects(service.errorIfWouldGoOverLimit('staff'), {
        message: 'This action would exceed the staff limit on your current plan.',
      });
      assert.deepEqual(codes(problems), ['count-override']);
    });

    it('ignores any other field, without a warning', async function () {
      const { service, problems, limits } = load({ staff: { max: 5, foo: 1 } });
      assert.deepEqual(await addOne(service, 'staff'), { refused: true, limit: 5 });
      assert.deepEqual(limits, { staff: { max: 5 } });
      assert.deepEqual(problems, []);
    });
  });

  describe('the host limits as a whole', function () {
    it('loads no limits, without a warning, when the host sets none', function () {
      for (const hostLimits of [undefined, null, {}]) {
        const { service, problems, limits } = load(hostLimits);
        assert.deepEqual(service.limits, {});
        assert.deepEqual(limits, {});
        assert.deepEqual(problems, []);
      }
    });

    it('loads no limits from anything that is not an object of limits, and warns', function () {
      for (const [hostLimits, type] of [
        ['x', 'string'],
        [5, 'number'],
        [[{ staff: { max: 2 } }], 'array'],
      ] as const) {
        const { service, problems } = load(hostLimits);
        assert.deepEqual(service.limits, {});
        assert.deepEqual(codes(problems), ['limits-not-object']);
        assert.equal(problems[0]?.value?.type, type);
      }
    });

    it('stops loading at the first limit it cannot set up, in the host\'s order, and warns about every limit', function () {
      const { service, problems, names, loadError } = load({
        staff: { max: 2 },
        emails: { maxPeriodic: 10 },
        customIntegrations: { disabled: 'yes' },
      });
      assert.equal(loadError, 'Attempted to setup a periodic max limit without a subscription');
      assert.equal(service.isLimited('staff'), true);
      assert.equal(service.isLimited('emails'), false);
      assert.equal(service.isLimited('customIntegrations'), false);
      assert.deepEqual(names, ['staff', 'emails', 'customIntegrations']);
      // Including the limit after the one that stopped loading.
      assert.deepEqual(codes(problems), ['periodic-without-subscription', 'disabled-refused']);

      const first = load({ customThemes: { allowlist: [] }, staff: { max: 2 } });
      assert.equal(first.service.isLimited('staff'), false);
    });

    it('never throws, whatever the host sets', function () {
      for (const hostLimits of [
        'everything',
        { staff: 'yes' },
        { staff: { max: Symbol('x') } },
        { staff: { max: 1n } },
        { constructor: { max: 2 } },
        Object.create(null),
      ]) {
        assert.doesNotThrow(() => parseHostLimits(hostLimits));
      }
    });

    it('never quotes long text or a host\'s error wording', function () {
      const wording = 'Your plan supports up to {{max}} staff users, contact support@example.com';
      const { problems } = load({
        staff: { max: 'a'.repeat(40), error: { wording } },
        customThemes: { allowlist: wording },
      });
      const logged = JSON.stringify(problems);
      assert.ok(!logged.includes('aaaa'), logged);
      assert.ok(!logged.includes('support@example.com'), logged);
      assert.deepEqual(problems[0]?.value, { type: 'string', length: 40 });
    });
  });
});
