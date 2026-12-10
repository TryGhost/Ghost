import { strict as assert } from 'node:assert';

import { describe, it } from 'vitest';

import errors from './fixtures/errors.ts';

import config from '../src/config.ts';
import { hostLimitsSchema, parseHostLimits, type HostLimitProblem } from '../src/host-config.ts';
import { LimitService } from '../src/limit-service.ts';
import type { Db } from '../src/types.ts';

// The rules are the "Proposed" column of the proposal on PLA-703, approved on 9 December:
// each limit is read on its own, an invalid one is not loaded and leaves its feature
// unlimited with one warning, and every other limit still loads.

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
          // `value` is the staff invitation email counter, which starts empty.
          return () => Promise.resolve({ count, users: count, invites: 0, value: null });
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

/** `hostSettings:subscription` as a host sets it. */
const SUBSCRIPTION = { start: '2026-11-15T00:00:00.000Z' };

function load(hostLimits: unknown, hostSubscription?: unknown, count = COUNT) {
  const parsed = parseHostLimits(hostLimits, { subscription: hostSubscription });
  const service = new LimitService();
  service.loadLimits({ limits: parsed.limits, subscription: parsed.subscription, db: dbCounting(count), errors });
  return { service, ...parsed };
}

function codes(problems: HostLimitProblem[]): string[] {
  return problems.map(({ code }) => code);
}

/** What adding one more does: whether it is refused, and the limit the refusal reports. */
async function addOne(service: LimitService, name: string, options = {}) {
  try {
    await service.errorIfWouldGoOverLimit(name, options);
    return { refused: false };
  } catch (error) {
    assert.ok(error instanceof errors.HostLimitError, `expected a HostLimitError, got ${String(error)}`);
    return { refused: true, limit: (error as { errorDetails?: { limit?: unknown } }).errorDetails?.limit };
  }
}

/** Asserts the limit was not loaded, with one warning that names it and the reason. */
function assertRefused(loaded: ReturnType<typeof load>, name: string, code: string, label = '') {
  assert.equal(loaded.service.isLimited(name), false, label);
  assert.equal(name in loaded.limits, false, label);
  const named = loaded.problems.filter((problem) => problem.limit === name);
  assert.deepEqual(
    named.map(({ code: found, limitLoaded }) => ({ code: found, limitLoaded })),
    [{ code, limitLoaded: false }],
    label,
  );
}

describe('The host configuration the service accepts', function () {
  it('names every limit the package supports, and nothing else', function () {
    assert.deepEqual(Object.keys(hostLimitsSchema.unwrap().unwrap().shape).sort(), Object.keys(config).sort());
  });

  it('accepts well-formed limits of each kind, in their accepted form', function () {
    const result = hostLimitsSchema.safeParse({
      staff: { max: 5, error: 'Upgrade' },
      members: { max: ' 1000 ' },
      emails: { maxPeriodic: 10, error: null },
      customThemes: { allowlist: ['casper'] },
      customIntegrations: { disabled: 'false' },
      limitAnalytics: {},
    });
    assert.equal(result.success, true);
    assert.equal(result.data?.members?.max, 1000);
    assert.equal(result.data?.customIntegrations?.disabled, false);
  });

  it('accepts no limits as null or undefined, and refuses any other value that is not an object', function () {
    assert.equal(hostLimitsSchema.safeParse(null).success, true);
    assert.equal(hostLimitsSchema.safeParse(undefined).success, true);
    for (const hostLimits of ['staff', 5, true, [{ staff: { max: 2 } }]]) {
      assert.equal(hostLimitsSchema.safeParse(hostLimits).success, false, JSON.stringify(hostLimits));
    }
  });

  it('reads a key set to undefined as one left out', function () {
    for (const hostLimits of [{ staff: undefined }, { staff: { max: undefined } }, { customThemes: { allowlist: undefined } }]) {
      assert.equal(hostLimitsSchema.safeParse(hostLimits).success, true);
    }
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
      { Staff: { max: 2 } },
    ]) {
      assert.equal(hostLimitsSchema.safeParse(limits).success, false, JSON.stringify(limits));
    }
  });
});

describe('The schema and the parse', function () {
  // The schema and the parse state which kinds each limit may be separately; the rules for
  // a value, such as a count, are one schema both use. With a subscription, which the
  // schema cannot see, they must accept the same configurations and give the same limits.
  const values = (field: string, list: unknown[]) => list.map((value) => ({ [field]: value }));
  const counts = [5, 0, '2', ' 10 ', 'two', '', null, false, true, -1, 5.5, '1e1', '0x10', [10], {}, undefined];
  const disabled = [true, false, null, 'true', 'false', 0, '', 1, 'no', undefined];
  const allowlists = [['casper'], ['Casper'], [], null, {}, 5, 'casper', [1, 'casper'], [''], { 0: 'casper', length: 1 }];
  const errorsText = ['Upgrade', null, '', 7, ['x'], [], {}, true, undefined];
  const configurations: unknown[] = [
    ...['staff', 'members', 'uploads', 'inviteEmails'].flatMap((name) =>
      [...values('max', counts), ...values('maxPeriodic', counts)].map((limit) => ({ [name]: limit })),
    ),
    ...values('maxPeriodic', counts).map((limit) => ({ emails: limit })),
    ...values('max', counts).map((limit) => ({ emails: limit })),
    ...['customIntegrations', 'limitAnalytics', 'publicSiteAccess', 'customThemes', 'emails', 'staff'].flatMap((name) =>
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
    { staff: undefined },
    { staff: {} },
    { staff: { max: 5, maxPeriodic: 3 } },
    { staff: { max: 2, allowlist: ['a'] } },
    { staff: { maxPeriodic: 3, allowlist: ['a'] } },
    { staff: { max: 5, maxPeriodic: undefined } },
    { staff: { max: 5, disabled: 'no' } },
    { staff: { max: 5, foo: 1 } },
    { staff: { max: 5, currentCountQuery: 'x' } },
    { staff: { max: 5, formatter: 'y' } },
    { subdirectory: { disabled: true } },
    { Staff: { max: 2 } },
    { Staff: undefined, staff: { max: 2 } },
    { custom_integrations: { disabled: true } },
    { staff: { max: 9007199254740992 } },
    { staff: { max: '9007199254740992' } },
    { staff: { max: 9007199254740994 } },
    { staff: { max: '9007199254740993' } },
    new Date(0),
    null,
    undefined,
    'x',
    5,
    [{ staff: { max: 2 } }],
  ];

  /** The schema's output as `loadLimits` takes it: supported names only, and no empty message. */
  function asLimits(output: unknown): Record<string, unknown> {
    const limits = Object.entries(output ?? {}).filter(
      ([name, limit]) => Object.hasOwn(config, name) && limit !== undefined,
    );
    return Object.fromEntries(
      limits.map(([name, limit]) => [
        name,
        Object.fromEntries(Object.entries(limit as object).filter(([field, value]) => value !== undefined && (field !== 'error' || value))),
      ]),
    );
  }

  it('accepts a configuration exactly when the parse loads every limit in it, in the same form', function () {
    for (const hostLimits of configurations) {
      const label = JSON.stringify(hostLimits) ?? String(hostLimits);
      const parsed = parseHostLimits(hostLimits, { subscription: SUBSCRIPTION });
      const refusals = parsed.problems.filter(({ limitLoaded }) => !limitLoaded);
      const schema = hostLimitsSchema.safeParse(hostLimits);
      assert.equal(schema.success, refusals.length === 0, `${label}: ${JSON.stringify(refusals)}`);
      if (schema.success) {
        assert.deepEqual(asLimits(schema.data), parsed.limits, label);
      }
    }
  });
});

describe('Parsing host limits', function () {
  describe('the four cases in PLA-703', function () {
    it('enforces a max of "2" as the number 2, and warns it is coerced', async function () {
      const { service, problems } = load({ staff: { max: '2' } });
      assert.deepEqual(await addOne(service, 'staff'), { refused: true, limit: 2 });
      assert.deepEqual(problems, [
        {
          code: 'count-coerced',
          limitLoaded: true,
          limit: 'staff',
          field: 'max',
          value: { type: 'string', value: '2', length: 1 },
        },
      ]);
    });

    it('enables a flag set to "false", and warns it is coerced', async function () {
      const { service, problems } = load({ customIntegrations: { disabled: 'false' } });
      assert.equal(service.isLimited('customIntegrations'), true);
      assert.equal(service.isDisabled('customIntegrations'), false);
      assert.deepEqual(await addOne(service, 'customIntegrations'), { refused: false });
      assert.deepEqual(problems, [
        {
          code: 'disabled-coerced',
          limitLoaded: true,
          limit: 'customIntegrations',
          field: 'disabled',
          value: { type: 'string', value: 'false', length: 5 },
        },
      ]);
    });

    it('does not load a limit that is not an object', function () {
      const loaded = load({ staff: 5 });
      assertRefused(loaded, 'staff', 'limit-not-object');
      assert.deepEqual(loaded.problems[0]?.value, { type: 'number', value: 5 });
    });

    it('does not load a max of "two"', function () {
      assertRefused(load({ staff: { max: 'two' } }), 'staff', 'count-refused');
    });
  });

  describe('counted limits', function () {
    // [value, the whole number it is enforced as (null: not loaded), warning]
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
      [[10], null, 'count-refused'],
      [['5'], null, 'count-refused'],
      ['1e1', null, 'count-refused'],
      ['0x10', null, 'count-refused'],
      ['', null, 'count-refused'],
      [null, null, 'count-refused'],
      [false, null, 'count-refused'],
      [[], null, 'count-refused'],
      [true, null, 'count-refused'],
      [-1, null, 'count-refused'],
      ['-1', null, 'count-refused'],
      [5.5, null, 'count-refused'],
      ['5.5', null, 'count-refused'],
      ['99999999999999999999', null, 'count-refused'],
      // 2⁵³ is the largest count; the cutoff decides only what happens above it.
      [2 ** 53 - 1, 2 ** 53 - 1, undefined],
      [2 ** 53, 2 ** 53, undefined],
      ['9007199254740992', 2 ** 53, 'count-coerced'],
      [2 ** 53 + 2, null, 'count-refused'],
      ['9007199254740993', null, 'count-refused'],
      // Leading zeros do not count towards the cutoff.
      ['000000000000000000009007199254740992', 2 ** 53, 'count-coerced'],
      ['0000000000000000000010', 10, 'count-coerced'],
      [Infinity, null, 'count-refused'],
    ];
    // Both sides of every number above, so a value enforced as 10 cannot pass as one that
    // is not loaded, nor 0 as 1.
    const counts = [0, 1, 2, 4, 5, 9, 10, 11, 16, 20, 1000];

    for (const [field, name, subscription] of [
      ['max', 'staff', undefined],
      ['maxPeriodic', 'emails', SUBSCRIPTION],
    ] as const) {
      for (const [value, enforcedAs, warning] of cases) {
        it(`${name} ${field} ${JSON.stringify(value)}`, async function () {
          for (const count of counts) {
            const label = `at a count of ${count}`;
            const loaded = load({ [name]: { [field]: value } }, subscription, count);
            if (enforcedAs === null) {
              assertRefused(loaded, name, warning!, label);
              assert.deepEqual(await addOne(loaded.service, name), { refused: false }, label);
              assert.equal(await loaded.service.checkIsOverLimit(name), undefined, label);
              continue;
            }
            const added = await addOne(loaded.service, name);
            assert.deepEqual(added, count + 1 > enforcedAs ? { refused: true, limit: enforcedAs } : { refused: false }, label);
            assert.equal(await loaded.service.checkIsOverLimit(name), count > enforcedAs, label);
            assert.deepEqual(codes(loaded.problems), warning ? [warning] : [], label);
          }
        });
      }
    }

    it('reads every counted limit the same way', async function () {
      for (const name of ['members', 'newsletters', 'limitAutomations', 'allStaff', 'uploads', 'inviteEmails']) {
        const coerced = load({ [name]: { max: '2' } });
        assert.deepEqual(coerced.limits[name], { max: 2 }, name);
        assert.deepEqual(codes(coerced.problems), ['count-coerced'], name);
        assertRefused(load({ [name]: { max: true } }), name, 'count-refused', name);
      }
    });

    it('checks an upload against the accepted max only', async function () {
      for (const [max, refuses] of [
        [5000000, true],
        ['5000000', true],
        [[5000000], false],
        ['5e6', false],
        ['5MB', false],
      ] as const) {
        const { service } = load({ uploads: { max } });
        const check = service.errorIfIsOverLimit('uploads', { currentCount: 5000001 });
        if (refuses) {
          await assert.rejects(check, { message: 'This action would exceed the uploads limit on your current plan.' });
        } else {
          await check;
        }
        await service.errorIfIsOverLimit('uploads', { currentCount: 5000000 });
      }
    });
  });

  describe('shape and kind', function () {
    it('does not load any entry that is not an object', function () {
      for (const value of [5, true, '5', null, []]) {
        assertRefused(load({ staff: value }), 'staff', 'limit-not-object', JSON.stringify(value));
      }
    });

    it('loads a limit with no fields as a flag that is not disabled, without a warning', async function () {
      const { service, problems } = load({ staff: {} });
      assert.equal(service.isLimited('staff'), true);
      assert.equal(service.isDisabled('staff'), false);
      assert.deepEqual(await addOne(service, 'staff'), { refused: false });
      assert.deepEqual(problems, []);
    });

    it('does not load a limit with more than one kind', function () {
      for (const limit of [
        { max: 5, maxPeriodic: 3 },
        { max: '2', allowlist: ['a'] },
        { maxPeriodic: 3, allowlist: ['a'] },
      ]) {
        const loaded = load({ staff: limit }, SUBSCRIPTION);
        assertRefused(loaded, 'staff', 'kind-conflict', JSON.stringify(limit));
      }
      assert.deepEqual(load({ staff: { max: 5, maxPeriodic: 3 } }).problems[0]?.fields, ['max', 'maxPeriodic']);
    });

    it('ignores disabled next to another kind, without a warning', async function () {
      const { service, problems } = load({ staff: { max: 2, disabled: 'no' } }, undefined, 1);
      assert.deepEqual(await addOne(service, 'staff'), { refused: false });
      assert.deepEqual(await addOne(load({ staff: { max: 2, disabled: true } }, undefined, 2).service, 'staff'), {
        refused: true,
        limit: 2,
      });
      assert.deepEqual(problems, []);
    });

    it('does not load a max on a limit with nothing to count', function () {
      for (const name of ['customIntegrations', 'customThemes', 'publicSiteAccess']) {
        for (const field of ['max', 'maxPeriodic']) {
          assertRefused(load({ [name]: { [field]: 5 } }, SUBSCRIPTION), name, 'kind-not-supported', `${name} ${field}`);
        }
      }
    });

    it('loads uploads with a max, and not with a maxPeriodic', async function () {
      const { service, problems } = load({ uploads: { max: 5 } });
      await assert.rejects(service.errorIfIsOverLimit('uploads', { currentCount: 6 }));
      await service.errorIfIsOverLimit('uploads', { currentCount: 5 });
      assert.deepEqual(problems, []);
      for (const [uploads, subscription] of [
        [{ maxPeriodic: 10 }, SUBSCRIPTION],
        [{ maxPeriodic: 10 }, undefined],
        [{ maxPeriodic: '10', currentCountQuery: null }, SUBSCRIPTION],
        [{ maxPeriodic: 10, currentCountQuery: () => 0 }, SUBSCRIPTION],
      ] as const) {
        const label = `${JSON.stringify(uploads)} ${subscription ? 'with' : 'without'} a subscription`;
        assertRefused(load({ uploads }, subscription), 'uploads', 'kind-not-supported', label);
        assert.equal(parseHostLimits({ uploads }, { subscription }).problems[0]?.field, 'maxPeriodic', label);
      }
    });

    it('does not load an allowlist on any limit except customThemes', function () {
      for (const name of ['staff', 'customIntegrations', 'publicSiteAccess']) {
        const loaded = load({ [name]: { allowlist: ['casper'] } });
        assertRefused(loaded, name, 'kind-not-supported', name);
        assert.doesNotThrow(() => loaded.service.isDisabled(name));
      }
    });

    it('does not load emails with a plain max', function () {
      assertRefused(load({ emails: { max: 3 } }, SUBSCRIPTION), 'emails', 'emails-max');
    });

    it('applies a periodic max on a limit that counts without a period, as its max', async function () {
      const { service, problems } = load({ staff: { maxPeriodic: 2 } }, SUBSCRIPTION, 2);
      assert.deepEqual(await addOne(service, 'staff'), { refused: true, limit: 2 });
      assert.deepEqual(problems, []);
    });

    it('applies disabled on a counted limit as a flag, without a warning', async function () {
      const staff = load({ staff: { disabled: true } });
      assert.deepEqual(await addOne(staff.service, 'staff'), { refused: true, limit: undefined });
      const members = load({ members: { disabled: true } });
      await members.service.errorIfIsOverLimit('members');
      assert.deepEqual([...staff.problems, ...members.problems], []);
    });
  });

  describe('flags', function () {
    // [disabled, whether the feature is disabled (null: not loaded), warning]
    const cases: [unknown, boolean | null, string | undefined][] = [
      [true, true, undefined],
      [false, false, undefined],
      [null, false, undefined],
      ['true', true, 'disabled-coerced'],
      ['false', false, 'disabled-coerced'],
      [0, null, 'disabled-refused'],
      ['', null, 'disabled-refused'],
      [1, null, 'disabled-refused'],
      ['no', null, 'disabled-refused'],
      ['yes', null, 'disabled-refused'],
      [{}, null, 'disabled-refused'],
    ];

    for (const [disabled, isDisabled, warning] of cases) {
      it(`disabled ${JSON.stringify(disabled)}`, async function () {
        for (const name of ['customIntegrations', 'limitStripeConnect', 'limitAnalytics', 'limitSocialWeb', 'limitCustomFields', 'publicSiteAccess', 'customThemes']) {
          const loaded = load({ [name]: { disabled } });
          if (isDisabled === null) {
            assertRefused(loaded, name, warning!, name);
            assert.equal(loaded.service.isDisabled(name), undefined, name);
            continue;
          }
          assert.equal(loaded.service.isDisabled(name), isDisabled, name);
          assert.equal((await addOne(loaded.service, name)).refused, isDisabled, name);
          assert.deepEqual(codes(loaded.problems), warning ? [warning] : [], name);
        }
      });
    }

    it('leaves a flag without disabled enabled, without a warning', function () {
      const { service, problems } = load({ limitSocialWeb: {}, limitAnalytics: { disabled: undefined } });
      assert.equal(service.isDisabled('limitSocialWeb'), false);
      assert.equal(service.isDisabled('limitAnalytics'), false);
      assert.deepEqual(problems, []);
    });
  });

  describe('allowlists', function () {
    it('matches an accepted allowlist exactly and case-sensitively', async function () {
      const { service, problems } = load({ customThemes: { allowlist: ['casper', 'Source'] } });
      for (const [value, refused] of [
        ['casper', false],
        ['Source', false],
        ['source', true],
        ['cas', true],
      ] as const) {
        assert.equal(await service.checkWouldGoOverLimit('customThemes', { value }), refused, value);
      }
      assert.deepEqual(problems, []);
    });

    it('does not load any other allowlist', function () {
      for (const allowlist of [[], null, {}, 5, true, 'casper', 'casper,source', [1, 'casper'], [''], { 0: 'casper', length: 1 }]) {
        assertRefused(load({ customThemes: { allowlist } }), 'customThemes', 'allowlist-refused', JSON.stringify(allowlist));
      }
    });

    it('answers the sweep of every limit once a refused allowlist is left out', async function () {
      const { service } = load({ customThemes: { allowlist: 'casper' }, staff: { max: 10 } });
      assert.equal(await service.checkIfAnyOverLimit(), false);
    });
  });

  describe('periodic limits and the subscription', function () {
    it('loads a periodic limit with an ISO 8601 start, including a date alone or a future one', function () {
      for (const start of ['2026-11-15T00:00:00.000Z', '2026-11-15', '2030-01-01']) {
        const { service, subscription, problems } = load({ emails: { maxPeriodic: 10 } }, { start });
        assert.equal(service.isLimited('emails'), true, start);
        assert.deepEqual(subscription, { startDate: start, interval: 'month' });
        assert.deepEqual(problems, [], start);
      }
    });

    it('does not load a periodic limit without a subscription or a start', function () {
      for (const hostSubscription of [undefined, null, true, {}, { start: '' }, { start: null }, { start: 0 }]) {
        const loaded = load({ emails: { maxPeriodic: 10 }, inviteEmails: { maxPeriodic: 3 } }, hostSubscription);
        assert.equal(loaded.subscription, undefined);
        const label = JSON.stringify(hostSubscription) ?? 'undefined';
        assertRefused(loaded, 'emails', 'periodic-without-subscription', label);
        assertRefused(loaded, 'inviteEmails', 'periodic-without-subscription', label);
      }
    });

    it('does not load a periodic limit whose start is not ISO 8601', function () {
      for (const start of ['not a date', '15/11/2026', 1763164800000, ['2026-11-15']]) {
        const loaded = load({ emails: { maxPeriodic: 10 }, staff: { maxPeriodic: 2 }, members: { max: 5 } }, { start });
        const label = JSON.stringify(start);
        assert.equal(loaded.subscription, undefined, label);
        assertRefused(loaded, 'emails', 'start-not-iso', label);
        assertRefused(loaded, 'staff', 'start-not-iso', label);
        assert.equal(loaded.service.isLimited('members'), true, label);
        assert.equal(loaded.problems[0]?.field, 'subscription.start');
      }
    });

    it('ignores an interval or a start written on the limit, without a warning', function () {
      const { limits, problems } = load(
        { emails: { maxPeriodic: 10, interval: 'year', startDate: 'x' } },
        SUBSCRIPTION,
      );
      assert.deepEqual(limits, { emails: { maxPeriodic: 10 } });
      assert.deepEqual(problems, []);
    });
  });

  describe('names', function () {
    it('ignores a name it does not know, without a warning', function () {
      const { service, problems } = load({ subdirectory: { disabled: true }, staff: { max: 2 } });
      assert.equal(service.isLimited('staff'), true);
      assert.equal(service.isLimited('subdirectory'), false);
      assert.deepEqual(problems, []);
    });

    it('does not load a known name spelled another way', function () {
      for (const [key, name] of [
        ['Staff', 'staff'],
        ['custom_integrations', 'customIntegrations'],
        ['CustomIntegrations', 'customIntegrations'],
      ] as const) {
        const loaded = load({ [key]: { disabled: true } });
        assertRefused(loaded, name, 'limit-name-respelled', key);
        assert.equal(loaded.problems[0]?.key, key);
      }
    });

    it('applies the exact name when both spellings are set, in either order', async function () {
      for (const hostLimits of [
        { Staff: { max: 50 }, staff: { max: 2 } },
        { staff: { max: 2 }, Staff: { max: 50 } },
      ]) {
        const { service, problems } = load(hostLimits, undefined, 2);
        assert.deepEqual(await addOne(service, 'staff'), { refused: true, limit: 2 });
        assert.deepEqual(problems.map(({ code, limitLoaded }) => ({ code, limitLoaded })), [
          { code: 'limit-name-respelled', limitLoaded: false },
        ]);
      }
    });
  });

  describe('other fields', function () {
    it('uses an error written as text, filling in its variables', async function () {
      const { service } = load({ staff: { max: 5, error: '{{max}} of {{count}} {{name}}' } });
      await assert.rejects(service.errorIfWouldGoOverLimit('staff'), { message: '5 of 5 staff' });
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

    it('ignores an error that is not text, keeping the limit with its default message, and warns', async function () {
      for (const error of [7, ['x'], [], {}, true, { toString: null }]) {
        const label = String(JSON.stringify(error));
        const loaded = load({
          staff: { max: 5, error },
          customIntegrations: { disabled: true, error },
          customThemes: { allowlist: ['source'], error },
        });
        await assert.rejects(loaded.service.errorIfWouldGoOverLimit('staff'), {
          message: 'This action would exceed the staff limit on your current plan.',
        });
        await assert.rejects(loaded.service.errorIfWouldGoOverLimit('customIntegrations'), {
          message: 'Your plan does not support custom integrations. Please upgrade to enable custom integrations.',
        });
        await assert.rejects(loaded.service.errorIfWouldGoOverLimit('customThemes', { value: 'casper' }), {
          message: 'This action would exceed the custom themes limit on your current plan.',
        });
        assert.deepEqual(
          loaded.problems.map(({ code, limitLoaded, limit }) => ({ code, limitLoaded, limit })),
          ['staff', 'customIntegrations', 'customThemes'].map((limit) => ({ code: 'error-not-text', limitLoaded: true, limit })),
          label,
        );
      }
    });

    it('ignores a count query, a formatter or any other field the host wrote, without a warning', async function () {
      const { service, limits, problems } = load(
        { staff: { max: 5, currentCountQuery: 'x', foo: 1 }, uploads: { max: 5000000, error: 'Up to {{max}}', formatter: 'y' } },
        undefined,
        5,
      );
      assert.deepEqual(limits, { staff: { max: 5 }, uploads: { max: 5000000, error: 'Up to {{max}}' } });
      // Ghost's own count and formatter apply.
      assert.deepEqual(await addOne(service, 'staff'), { refused: true, limit: 5 });
      await assert.rejects(service.errorIfIsOverLimit('uploads', { currentCount: 5000001 }), { message: 'Up to 5MB' });
      assert.deepEqual(problems, []);
    });
  });

  describe('the host limits as a whole', function () {
    it('loads no limits, without a warning, when the host sets none', function () {
      for (const hostLimits of [undefined, null, {}]) {
        const { limits, problems } = load(hostLimits);
        assert.deepEqual(limits, {});
        assert.deepEqual(problems, []);
      }
    });

    it('loads no limits from anything that is not an object of limits, and warns', function () {
      for (const hostLimits of ['staff', 5, [{ staff: { max: 2 } }]]) {
        const { limits, problems } = load(hostLimits);
        assert.deepEqual(limits, {});
        assert.deepEqual(
          problems.map(({ code, limitLoaded }) => ({ code, limitLoaded })),
          [{ code: 'limits-not-object', limitLoaded: false }],
        );
      }
    });

    it('reads each limit on its own: an invalid one is left out and the rest still load', async function () {
      const loaded = load({
        staff: { max: 2 },
        emails: { maxPeriodic: 10 },
        customThemes: { allowlist: [] },
        customIntegrations: { disabled: true },
        members: { max: 'two', maxPeriodic: -1, error: 7 },
      });
      assert.equal(loaded.service.isLimited('staff'), true);
      assert.equal(loaded.service.isDisabled('customIntegrations'), true);
      assertRefused(loaded, 'emails', 'periodic-without-subscription');
      assertRefused(loaded, 'customThemes', 'allowlist-refused');
      // One warning for a refused limit, with the first reason it is refused.
      assertRefused(loaded, 'members', 'kind-conflict');
      assert.equal(loaded.problems.length, 3);
    });

    it('never throws, and never loads a limit whose checks fail other than by refusing', async function () {
      const values: unknown[] = [
        undefined, null, true, 0, 5, '5', 'two', [], [5], ['casper'], {}, { toString: null }, Symbol('x'), 1n,
      ];
      const hostConfigurations: unknown[] = [
        'everything',
        Object.create(null),
        { constructor: { max: 2 } },
        { __proto__: { staff: { max: 1 } } },
      ];
      for (const name of Object.keys(config)) {
        for (const field of ['max', 'maxPeriodic', 'disabled', 'allowlist', 'error']) {
          for (const value of values) {
            hostConfigurations.push({ [name]: { [field]: value } });
          }
        }
        hostConfigurations.push({ [name]: values });
      }
      for (const hostLimits of hostConfigurations) {
        for (const hostSubscription of [undefined, SUBSCRIPTION, { start: 'x' }]) {
          const loaded = load(hostLimits, hostSubscription);
          for (const name of Object.keys(loaded.limits)) {
            for (const check of ['errorIfWouldGoOverLimit', 'errorIfIsOverLimit'] as const) {
              await loaded.service[check](name, { value: 'casper' }).catch((error: unknown) => {
                assert.ok(error instanceof errors.HostLimitError, `${name} ${check}: ${String(error)}`);
              });
            }
          }
        }
      }
    });

    it('never quotes long text or a host\'s error wording', function () {
      const wording = 'Your plan supports up to {{max}} staff users, contact support@example.com';
      const { problems } = load({
        staff: { max: 2, error: { wording } },
        members: { max: 'a'.repeat(40) },
        customThemes: { allowlist: wording },
      });
      const logged = JSON.stringify(problems);
      assert.ok(!logged.includes('aaaa'), logged);
      assert.ok(!logged.includes('support@example.com'), logged);
      assert.deepEqual(problems[1]?.value, { type: 'string', length: 40 });
    });
  });
});
