import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import errors from '@tryghost/errors';
import sinon from 'sinon';
import { afterEach, describe, it } from 'vitest';
import { z } from 'zod';
import {
  databaseNow,
  type DatabaseDate,
  DbDate,
  DbDateText,
  fromDatabaseDate,
  toDatabaseDate,
} from '../../src/database/index.ts';

/** The codec's source, which the timezone tests load in plain Node with its own type stripping. */
const codecPath = fileURLToPath(new URL('../../src/database/date.ts', import.meta.url));

/**
 * Strings the codec reads, from the forms it keeps: `YYYY-MM-DD`, then optionally a space or `T`
 * and `HH:MM:SS`, a fraction of 1 to 9 digits cut to milliseconds, and `Z` or `±HH:MM`; and the
 * signed six-digit years `toISOString()` writes, before year 0 and after 9999, in the form with
 * `T`. A string without an offset is UTC. `databaseDate` is what `toDatabaseDate` writes and
 * `date` the instant the readers return. `droppedStrings` lists the looser forms the codec rejects.
 */
const acceptedStrings = [
  {
    input: '2020-01-01 12:34:56',
    databaseDate: '2020-01-01 12:34:56',
    date: '2020-01-01T12:34:56.000Z',
  },
  {
    input: '2020-01-01T12:34:56',
    databaseDate: '2020-01-01 12:34:56',
    date: '2020-01-01T12:34:56.000Z',
  },
  { input: '2020-01-01', databaseDate: '2020-01-01 00:00:00', date: '2020-01-01T00:00:00.000Z' },
  {
    input: '2020-01-01 12:34:56Z',
    databaseDate: '2020-01-01 12:34:56',
    date: '2020-01-01T12:34:56.000Z',
  },
  {
    input: '2020-01-01T12:34:56Z',
    databaseDate: '2020-01-01 12:34:56',
    date: '2020-01-01T12:34:56.000Z',
  },
  {
    input: '2020-01-01T12:34:56.123Z',
    databaseDate: '2020-01-01 12:34:56',
    date: '2020-01-01T12:34:56.123Z',
  },
  // Fractions are cut, never rounded. MySQL writes six digits inside JSON.
  {
    input: '2020-01-01 12:34:56.1',
    databaseDate: '2020-01-01 12:34:56',
    date: '2020-01-01T12:34:56.100Z',
  },
  {
    input: '2020-01-01 12:34:56.123',
    databaseDate: '2020-01-01 12:34:56',
    date: '2020-01-01T12:34:56.123Z',
  },
  {
    input: '2020-01-01 12:34:56.000000',
    databaseDate: '2020-01-01 12:34:56',
    date: '2020-01-01T12:34:56.000Z',
  },
  {
    input: '2020-01-01 12:34:56.123456',
    databaseDate: '2020-01-01 12:34:56',
    date: '2020-01-01T12:34:56.123Z',
  },
  {
    input: '2020-01-01 12:34:56.1234567',
    databaseDate: '2020-01-01 12:34:56',
    date: '2020-01-01T12:34:56.123Z',
  },
  {
    input: '2020-01-01 12:34:56.123456789',
    databaseDate: '2020-01-01 12:34:56',
    date: '2020-01-01T12:34:56.123Z',
  },
  {
    input: '2020-01-01 12:34:56.999999999',
    databaseDate: '2020-01-01 12:34:56',
    date: '2020-01-01T12:34:56.999Z',
  },
  {
    input: '2020-01-01T12:34:56.999999999Z',
    databaseDate: '2020-01-01 12:34:56',
    date: '2020-01-01T12:34:56.999Z',
  },
  // Offsets
  {
    input: '2020-01-01 12:34:56-04:00',
    databaseDate: '2020-01-01 16:34:56',
    date: '2020-01-01T16:34:56.000Z',
  },
  {
    input: '2020-01-01 12:34:56+00:00',
    databaseDate: '2020-01-01 12:34:56',
    date: '2020-01-01T12:34:56.000Z',
  },
  {
    input: '2020-01-01 12:34:56-00:00',
    databaseDate: '2020-01-01 12:34:56',
    date: '2020-01-01T12:34:56.000Z',
  },
  {
    input: '2020-01-01T12:34:56+05:30',
    databaseDate: '2020-01-01 07:04:56',
    date: '2020-01-01T07:04:56.000Z',
  },
  {
    input: '2020-01-01T12:34:56+14:00',
    databaseDate: '2019-12-31 22:34:56',
    date: '2019-12-31T22:34:56.000Z',
  },
  {
    input: '2020-01-01T12:34:56+23:59',
    databaseDate: '2019-12-31 12:35:56',
    date: '2019-12-31T12:35:56.000Z',
  },
  {
    input: '2020-01-01T12:34:56-23:59',
    databaseDate: '2020-01-02 12:33:56',
    date: '2020-01-02T12:33:56.000Z',
  },
  {
    input: '2020-01-01T12:34:56.123-04:00',
    databaseDate: '2020-01-01 16:34:56',
    date: '2020-01-01T16:34:56.123Z',
  },
  {
    input: '2020-01-01T12:34:56.123',
    databaseDate: '2020-01-01 12:34:56',
    date: '2020-01-01T12:34:56.123Z',
  },
  {
    input: '2020-01-01 12:34:56.123Z',
    databaseDate: '2020-01-01 12:34:56',
    date: '2020-01-01T12:34:56.123Z',
  },
  {
    input: '2020-01-01 12:34:56.123+05:30',
    databaseDate: '2020-01-01 07:04:56',
    date: '2020-01-01T07:04:56.123Z',
  },
  // A fraction of four digits is cut, and an offset can be under an hour.
  {
    input: '2020-01-01 12:34:56.1235',
    databaseDate: '2020-01-01 12:34:56',
    date: '2020-01-01T12:34:56.123Z',
  },
  {
    input: '2020-01-01T12:34:56-00:30',
    databaseDate: '2020-01-01 13:04:56',
    date: '2020-01-01T13:04:56.000Z',
  },
  // Calendar edges, and years that Date.UTC would read as 1900 to 1999
  {
    input: '2020-02-29 12:00:00',
    databaseDate: '2020-02-29 12:00:00',
    date: '2020-02-29T12:00:00.000Z',
  },
  {
    input: '2020-12-31 23:59:59',
    databaseDate: '2020-12-31 23:59:59',
    date: '2020-12-31T23:59:59.000Z',
  },
  {
    input: '0000-02-29 00:00:00',
    databaseDate: '0000-02-29 00:00:00',
    date: '0000-02-29T00:00:00.000Z',
  },
  {
    input: '0001-01-01 00:00:00',
    databaseDate: '0001-01-01 00:00:00',
    date: '0001-01-01T00:00:00.000Z',
  },
  {
    input: '0099-12-31 23:59:59',
    databaseDate: '0099-12-31 23:59:59',
    date: '0099-12-31T23:59:59.000Z',
  },
  {
    input: '9999-12-31 23:59:59',
    databaseDate: '9999-12-31 23:59:59',
    date: '9999-12-31T23:59:59.000Z',
  },
  // Signed years, as toISOString() writes them
  {
    input: '+010000-01-01T00:00:00.000Z',
    databaseDate: '10000-01-01 00:00:00',
    date: '+010000-01-01T00:00:00.000Z',
  },
  {
    input: '-000001-01-01T00:00:00.000Z',
    databaseDate: '-0001-01-01 00:00:00',
    date: '-000001-01-01T00:00:00.000Z',
  },
  {
    input: '+275760-09-13T00:00:00.000Z',
    databaseDate: '275760-09-13 00:00:00',
    date: '+275760-09-13T00:00:00.000Z',
  },
  {
    input: '-271821-04-20T00:00:00.000Z',
    databaseDate: '-271821-04-20 00:00:00',
    date: '-271821-04-20T00:00:00.000Z',
  },
];

/** Strings every reader and `toDatabaseDate` reject with `InternalServerError`. */
const rejectedStrings = [
  '',
  'not-a-date',
  '1577882096000',
  'Wed, 01 Jan 2020 12:34:56 GMT',
  'Wed Jan 01 2020 12:34:56 GMT+0000 (Coordinated Universal Time)',
  '2019-02-29 12:00:00',
  '2020-02-30 12:00:00',
  '2020-13-01 00:00:00',
  '0000-00-00 00:00:00',
  '2020-01-01 25:00:00',
  '2020-01-01 23:59:60',
  '2020-1-1 1:2:3',
  ' 2020-01-01 12:34:56',
  '2020-01-01  12:34:56',
  '10000-01-01T00:00:00Z',
  '+010000-01-01 12:00:00',
  `2020-01-01 12:34:56.${'1'.repeat(31)}`,
];

/**
 * Looser forms that the Luxon codec read and this one rejects with `InternalServerError`, as
 * PLA-732 decided. Ghost writes none of them.
 */
const droppedStrings = [
  // A time without seconds, or `24:00:00`
  '2020-01-01 12:34',
  '2020-01-01T12',
  '2020-01-01 24:00:00',
  // A time alone, which Luxon read as that time today, and a year-month or year alone
  '12:34:56',
  '2020-01',
  '2020',
  // Ordinal, week and basic forms
  '2020-032',
  '2020-W05-3',
  '20200101',
  '20200101T123456Z',
  '2020-01-01 123456',
  // Lowercase `t` and `z`, a comma before the fraction, and a fraction over 9 digits
  '2020-01-01t12:34:56z',
  '2020-01-01T12:34:56,123Z',
  '2020-01-01 12:34:56.1234567891',
  `2020-01-01 12:34:56.${'1'.repeat(30)}`,
  // Zones other than `Z` and `±HH:MM` within range, and a trailing space
  '2020-01-01 12:34:56 UTC',
  '2020-01-01 12:34:56 America/New_York',
  '2020-01-01T12:34:56+00:00[Europe/London]',
  '2020-01-01 12:34:56 +04:00',
  '2020-01-01 12:34:56+0400',
  '2020-01-01 12:34:56+04',
  '2020-01-01 12:34:56+24:00',
  '2020-01-01 12:34:56+23:60',
  '2020-01-01 12:34:56+24:70',
  '2020-01-01 12:34:56 ',
  // A signed year without a time, and years `toISOString()` never writes signed: -000000 and
  // +000000 to +009999
  '+010000-01-01',
  '-000000-01-01T00:00:00Z',
  '+000000-01-01T00:00:00Z',
  '+002020-01-01T00:00:00Z',
  '+009999-12-31T23:59:59Z',
];

/** Epoch milliseconds and Dates, which `DbDate` and the functions read and `DbDateText` rejects. */
const acceptedValues: Array<{
  name: string;
  input: DatabaseDate;
  databaseDate: string;
  date: string;
}> = [
  {
    name: 'epoch milliseconds',
    input: 1577882096000,
    databaseDate: '2020-01-01 12:34:56',
    date: '2020-01-01T12:34:56.000Z',
  },
  {
    name: 'fractional epoch milliseconds',
    input: 1577882096123.7,
    databaseDate: '2020-01-01 12:34:56',
    date: '2020-01-01T12:34:56.123Z',
  },
  {
    name: 'epoch 0',
    input: 0,
    databaseDate: '1970-01-01 00:00:00',
    date: '1970-01-01T00:00:00.000Z',
  },
  {
    name: 'epoch -1',
    input: -1,
    databaseDate: '1969-12-31 23:59:59',
    date: '1969-12-31T23:59:59.999Z',
  },
  {
    name: 'epoch -1.7, cut toward zero',
    input: -1.7,
    databaseDate: '1969-12-31 23:59:59',
    date: '1969-12-31T23:59:59.999Z',
  },
  {
    name: 'the latest epoch a Date holds',
    input: 8.64e15,
    databaseDate: '275760-09-13 00:00:00',
    date: '+275760-09-13T00:00:00.000Z',
  },
  {
    name: 'the earliest epoch a Date holds',
    input: -8.64e15,
    databaseDate: '-271821-04-20 00:00:00',
    date: '-271821-04-20T00:00:00.000Z',
  },
  {
    name: 'a Date',
    input: new Date('2020-01-01T12:34:56.789Z'),
    databaseDate: '2020-01-01 12:34:56',
    date: '2020-01-01T12:34:56.789Z',
  },
  {
    name: 'a Date in year 1',
    input: new Date('0001-01-01T00:00:00Z'),
    databaseDate: '0001-01-01 00:00:00',
    date: '0001-01-01T00:00:00.000Z',
  },
  {
    name: 'a Date in year 10000',
    input: new Date('+010000-01-01T00:00:00Z'),
    databaseDate: '10000-01-01 00:00:00',
    date: '+010000-01-01T00:00:00.000Z',
  },
  {
    name: 'a Date before year 0',
    input: new Date('-000001-01-01T00:00:00Z'),
    databaseDate: '-0001-01-01 00:00:00',
    date: '-000001-01-01T00:00:00.000Z',
  },
];

const asInput = (value: unknown) => value as DatabaseDate;

/** Values the functions reject with `InternalServerError`, and `DbDate` with the error named. */
const rejectedValues: Array<{ name: string; input: DatabaseDate; dbDate: 'internal' | 'zod' }> = [
  { name: 'an epoch after the latest a Date holds', input: 8.64e15 + 1, dbDate: 'internal' },
  { name: 'an epoch before the earliest a Date holds', input: -8.64e15 - 1, dbDate: 'internal' },
  { name: 'NaN', input: Number.NaN, dbDate: 'zod' },
  { name: 'Infinity', input: Number.POSITIVE_INFINITY, dbDate: 'zod' },
  { name: '-Infinity', input: Number.NEGATIVE_INFINITY, dbDate: 'zod' },
  { name: 'an invalid Date', input: new Date('not-a-date'), dbDate: 'zod' },
  { name: 'null', input: asInput(null), dbDate: 'zod' },
  { name: 'undefined', input: asInput(undefined), dbDate: 'zod' },
  { name: 'a boolean', input: asInput(true), dbDate: 'zod' },
  { name: 'an object', input: asInput({}), dbDate: 'zod' },
  { name: 'a bigint', input: asInput(1577882096000n), dbDate: 'zod' },
];

const isInvalidDatabaseDate = (error: unknown) =>
  error instanceof errors.InternalServerError && error.message === 'Invalid database date';

const isZodError = (error: unknown) => error instanceof z.ZodError;

describe('database date utilities', function () {
  const timezones = [
    { tz: 'UTC', expectedNaive: '2020-01-01T12:34:56.000Z' },
    { tz: 'Africa/Cairo', expectedNaive: '2020-01-01T10:34:56.000Z' },
    { tz: 'Europe/London', expectedNaive: '2020-01-01T12:34:56.000Z' },
    { tz: 'Pacific/Auckland', expectedNaive: '2019-12-31T23:34:56.000Z' },
  ];

  /**
   * Run some code in another timezone.
   *
   * We need to do this in a separate process in order to change the system timezone.
   */
  const runInOtherTimezones = async (toRun: string) => {
    // JSON.stringify does a good job wrapping strings in quotes and escaping.
    const s = JSON.stringify;

    await Promise.all(
      timezones.map(async ({ tz, expectedNaive }) => {
        const source = `
            const assert = require('node:assert/strict');
            const {DbDate, DbDateText, fromDatabaseDate, toDatabaseDate} = require(${s(codecPath)});

            assert.deepEqual(new Date('2020-01-01 12:34:56'), new Date(${s(expectedNaive)}), 'test setup');

            ${toRun}
            `;

        const child = spawn(process.execPath, ['-e', source], {
          stdio: 'inherit',
          env: { ...process.env, TZ: tz },
        });
        const [code] = await once(child, 'exit');
        assert.equal(code, 0, `Child process exited with code ${code}. 0 was expected`);
      }),
    );
  };

  describe('DbDate', function () {
    it('decodes database date strings as UTC', function () {
      assert.deepEqual(DbDate.decode('2020-01-01 12:34:56'), new Date('2020-01-01T12:34:56.000Z'));
    });

    it('decodes database date strings as UTC in other system timezones', async function () {
      await runInOtherTimezones(`
                assert.deepEqual(DbDate.decode('2020-01-01 12:34:56'), new Date('2020-01-01T12:34:56.000Z'));
            `);
    });
  });

  describe('toDatabaseDate', function () {
    it('converts Dates to database date strings', function () {
      const input = new Date('2024-06-01T12:34:56Z');
      const result = toDatabaseDate(input);
      assert.strictEqual(result, '2024-06-01 12:34:56');
    });

    it('converts epoch milliseconds to database date strings', function () {
      assert.strictEqual(toDatabaseDate(1577882096000), '2020-01-01 12:34:56');
    });

    it('converts Zulu date strings to database date strings', function () {
      const input = '2024-06-01T12:34:56Z';
      const result = toDatabaseDate(input);
      assert.strictEqual(result, '2024-06-01 12:34:56');
    });

    it('converts timezoned date strings to database date strings', function () {
      const input = '2024-06-01T12:34:56-04:00';
      const result = toDatabaseDate(input);
      assert.strictEqual(result, '2024-06-01 16:34:56');
    });

    it('converts unzoned strings to UTC date strings in your system timezone', function () {
      const input = '2020-01-01 12:34:56';
      const result = toDatabaseDate(input);
      assert.strictEqual(result, '2020-01-01 12:34:56');
    });

    it('converts unzoned strings to UTC date strings in other system timezones', async function () {
      await runInOtherTimezones(`
                assert.deepEqual(toDatabaseDate('2020-01-01 12:34:56'), '2020-01-01 12:34:56');
            `);
    });

    it('rejects invalid dates', function () {
      assert.throws(() => toDatabaseDate('not-a-date'), errors.InternalServerError);
      assert.throws(() => toDatabaseDate(new Date('not-a-date')), errors.InternalServerError);
    });
  });

  describe('fromDatabaseDate', function () {
    it('clones Date objects', function () {
      const input = new Date('2020-01-01T12:34:56Z');
      const result = fromDatabaseDate(input);
      assert.deepEqual(result, input, 'they are deep equal');
      assert.notEqual(result, input, 'they are not the same object');
    });

    it('converts strings to Date objects, parsing as UTC, in your system timezone', async function () {
      assert.deepEqual(
        fromDatabaseDate('2020-01-01T12:34:56.000Z'),
        new Date('2020-01-01T12:34:56.000Z'),
      );
    });

    it('preserves fractional seconds in database date strings', function () {
      assert.deepEqual(
        fromDatabaseDate('2020-01-01 12:34:56.123'),
        new Date('2020-01-01T12:34:56.123Z'),
      );
    });

    it('respects timezone offsets in ISO date strings', function () {
      assert.deepEqual(
        fromDatabaseDate('2020-01-01T12:34:56.123-04:00'),
        new Date('2020-01-01T16:34:56.123Z'),
      );
    });

    it('respects timezone offsets in SQL date strings', function () {
      assert.deepEqual(
        fromDatabaseDate('2020-01-01 12:34:56+00:00'),
        new Date('2020-01-01T12:34:56.000Z'),
      );
    });

    it('converts strings to Date objects, parsing as UTC, in other system timezones', async function () {
      await runInOtherTimezones(`
                assert.deepEqual(fromDatabaseDate('2020-01-01 12:34:56'), new Date('2020-01-01T12:34:56.000Z'));
                assert.deepEqual(fromDatabaseDate('2020-01-01 12:34:56.123'), new Date('2020-01-01T12:34:56.123Z'));
            `);
    });

    it('converts numbers to Date objects', function () {
      assert.deepEqual(fromDatabaseDate(1577882096000), new Date('2020-01-01T12:34:56.000Z'));
    });

    it('rejects malformed strings', function () {
      assert.throws(() => fromDatabaseDate('not-a-date'), errors.InternalServerError);
    });

    it('rejects invalid Date objects', function () {
      assert.throws(() => fromDatabaseDate(new Date('not-a-date')), errors.InternalServerError);
    });

    it('rejects non-finite numbers', function () {
      for (const input of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
        assert.throws(() => fromDatabaseDate(input), errors.InternalServerError);
      }
    });
  });

  describe('accepted strings', function () {
    for (const { input, databaseDate, date } of acceptedStrings) {
      it(`reads and writes ${JSON.stringify(input)}`, function () {
        assert.equal(toDatabaseDate(input), databaseDate);
        assert.equal(fromDatabaseDate(input).toISOString(), date);
        assert.equal(DbDate.decode(input).toISOString(), date);
        assert.equal(DbDateText.decode(input).toISOString(), date);
      });
    }

    it('reads and writes them the same in other system timezones', async function () {
      await runInOtherTimezones(`
                for (const {input, databaseDate, date} of ${JSON.stringify(acceptedStrings)}) {
                    assert.equal(toDatabaseDate(input), databaseDate, input);
                    assert.equal(fromDatabaseDate(input).toISOString(), date, input);
                    assert.equal(DbDate.decode(input).toISOString(), date, input);
                    assert.equal(DbDateText.decode(input).toISOString(), date, input);
                }
            `);
    });
  });

  describe('rejected strings', function () {
    for (const input of rejectedStrings) {
      it(`rejects ${JSON.stringify(input)} on every path`, function () {
        assert.throws(() => toDatabaseDate(input), isInvalidDatabaseDate);
        assert.throws(() => fromDatabaseDate(input), isInvalidDatabaseDate);
        assert.throws(() => DbDate.decode(input), isInvalidDatabaseDate);
        assert.throws(() => DbDateText.decode(input), isInvalidDatabaseDate);
      });
    }

    it('rejects them in other system timezones', async function () {
      // The error class under Node's own type stripping, which the child process uses, is
      // asserted in the next test.
      await runInOtherTimezones(`
                for (const input of ${JSON.stringify(rejectedStrings)}) {
                    assert.throws(() => toDatabaseDate(input), undefined, input);
                    assert.throws(() => fromDatabaseDate(input), undefined, input);
                    assert.throws(() => DbDate.decode(input), undefined, input);
                    assert.throws(() => DbDateText.decode(input), undefined, input);
                }
            `);
    });

    it("rejects them with InternalServerError under Node's own type stripping", async function () {
      await runInOtherTimezones(`
                const errors = require('node:module').createRequire(${JSON.stringify(codecPath)})('@tryghost/errors');
                const isInvalidDatabaseDate = (error) =>
                    error instanceof errors.InternalServerError && error.message === 'Invalid database date';
                for (const input of ${JSON.stringify([...rejectedStrings, ...droppedStrings])}) {
                    assert.throws(() => toDatabaseDate(input), isInvalidDatabaseDate, input);
                    assert.throws(() => fromDatabaseDate(input), isInvalidDatabaseDate, input);
                    assert.throws(() => DbDate.decode(input), isInvalidDatabaseDate, input);
                    assert.throws(() => DbDateText.decode(input), isInvalidDatabaseDate, input);
                }
            `);
    });
  });

  describe('dropped strings', function () {
    for (const input of droppedStrings) {
      it(`rejects ${JSON.stringify(input)} on every path`, function () {
        assert.throws(() => toDatabaseDate(input), isInvalidDatabaseDate);
        assert.throws(() => fromDatabaseDate(input), isInvalidDatabaseDate);
        assert.throws(() => DbDate.decode(input), isInvalidDatabaseDate);
        assert.throws(() => DbDateText.decode(input), isInvalidDatabaseDate);
      });
    }
  });

  describe('epoch milliseconds and Dates', function () {
    for (const { name, input, databaseDate, date } of acceptedValues) {
      it(`reads and writes ${name}`, function () {
        assert.equal(toDatabaseDate(input), databaseDate);
        assert.equal(fromDatabaseDate(input).toISOString(), date);
        assert.equal(DbDate.decode(input).toISOString(), date);
        assert.throws(() => DbDateText.decode(input as never), isZodError);
      });
    }

    for (const { name, input, dbDate } of rejectedValues) {
      it(`rejects ${name}`, function () {
        assert.throws(() => toDatabaseDate(input), isInvalidDatabaseDate);
        assert.throws(() => fromDatabaseDate(input), isInvalidDatabaseDate);
        assert.throws(
          () => DbDate.decode(input),
          dbDate === 'internal' ? isInvalidDatabaseDate : isZodError,
        );
        assert.throws(() => DbDateText.decode(input as never), isZodError);
      });
    }

    it('returns a copy of a Date it reads', function () {
      const input = new Date('2020-01-01T12:34:56Z');
      assert.notEqual(fromDatabaseDate(input), input);
      assert.notEqual(DbDate.decode(input), input);
    });
  });

  describe('safeParse', function () {
    it('throws on a malformed string instead of returning a failure', function () {
      assert.throws(() => DbDate.safeParse('not-a-date'), isInvalidDatabaseDate);
      assert.throws(() => DbDateText.safeParse('not-a-date'), isInvalidDatabaseDate);
    });

    it('returns a failure for input of the wrong type', function () {
      assert.equal(DbDate.safeParse(null).success, false);
      assert.equal(DbDate.safeParse(new Date('not-a-date')).success, false);
      assert.equal(DbDateText.safeParse(1577882096000).success, false);
    });
  });

  describe('encode', function () {
    it('passes the same Date through DbDate', function () {
      const input = new Date('2020-01-01T12:34:56.789Z');
      assert.equal(DbDate.encode(input), input);
    });

    it('writes a Date through DbDateText as toDatabaseDate does', function () {
      assert.equal(DbDateText.encode(new Date('2020-01-01T12:34:56.789Z')), '2020-01-01 12:34:56');
      assert.equal(DbDateText.encode(new Date('+010000-01-01T00:00:00Z')), '10000-01-01 00:00:00');
    });

    it('rejects anything but a valid Date', function () {
      assert.throws(() => DbDate.encode('2020-01-01 12:34:56' as never), isZodError);
      assert.throws(() => DbDate.encode(new Date('not-a-date')), isZodError);
      assert.throws(() => DbDateText.encode(new Date('not-a-date')), isZodError);
    });
  });

  describe('databaseNow', function () {
    let clock: sinon.SinonFakeTimers;

    afterEach(function () {
      clock.restore();
    });

    it('returns the current time cut to the whole second', function () {
      clock = sinon.useFakeTimers({ now: 1577882096789, toFake: ['Date'] });
      assert.equal(databaseNow().toISOString(), '2020-01-01T12:34:56.000Z');
    });
  });
});
