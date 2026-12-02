import assert from 'node:assert/strict';
import knex from 'knex';
import {
  type Condition,
  Filter,
  type ParsedFilter,
  builder as f,
  defaultTo,
  parseFilter,
} from '../../../../core/server/lib/filters';
import { combineNeFilters } from '../../../../core/server/lib/filters/nql-utils';

const noFilters: ParsedFilter[] = [];

// Every transformer Ghost passes returns a filter, so no API request reaches the rejection of one
// that doesn't. A transformer that returned nothing would otherwise leave a query without any
// condition, selecting every row.
describe('Unit: lib/filters', function () {
  it('rejects a transformer that returns something other than a filter', async function () {
    await assert.rejects(Filter.resolve('status:paid', [() => noFilters[0]], {}), {
      name: 'BadRequestError',
      message: 'Error parsing filter',
    });
  });

  // The Admin API adds its own condition to every mentions filter, the only model with a default
  // filter on this path, so no API request resolves a default filter without filter text. A
  // query without a filter still has the default's conditions.
  it('adds the default filter when there is no filter text', async function () {
    const db = knex({ client: 'mysql2' });
    try {
      const filter = await Filter.resolve(undefined, [defaultTo(f.eq('deleted', false))], {});
      const qb = db('mentions');
      filter.querySQL(qb, { relations: {} });
      const { sql, bindings } = qb.toSQL();
      assert.equal(sql, 'select * from `mentions` where `mentions`.`deleted` = ?');
      assert.deepEqual(bindings, [false]);
    } finally {
      await db.destroy();
    }
  });

  it('builds the filter the parser reads from the same condition written as text', function () {
    const cases: Array<[Condition, string]> = [
      [f.eq('status', 'paid'), 'status:paid'],
      [f.eq('slug', '1'), "slug:'1'"],
      [f.eq('value', 1), 'value:1'],
      [f.eq('deleted', false), 'deleted:false'],
      [f.ne('status', 'paid'), 'status:-paid'],
      [f.ne('email_sent_at', null), 'email_sent_at:-null'],
      [f.in('status', ['paid', 'comped']), 'status:[paid,comped]'],
      [f.notIn('status', ['paid', 'comped']), 'status:-[paid,comped]'],
      [f.isNull('email_sent_at'), 'email_sent_at:null'],
      [f.lt('value', 1), 'value:<1'],
      [f.lte('value', 1), 'value:<=1'],
      [f.gt('value', 1), 'value:>1'],
      [f.gte('value', 1), 'value:>=1'],
      [
        f.lt('created_at', new Date('2026-01-02T03:04:05.006Z')),
        "created_at:<'2026-01-02T03:04:05.006Z'",
      ],
      [f.and(f.eq('a', 1)), '(a:1)'],
      [f.and(f.eq('a', 1), f.eq('b', 2), f.eq('c', 3)), 'a:1+b:2+c:3'],
      [f.or(f.eq('a', 1), f.eq('b', 2)), 'a:1,b:2'],
      [f.or(f.and(f.eq('a', 1), f.eq('b', 2)), f.eq('c', 3)), 'a:1+b:2,c:3'],
      [f.and(f.eq('a', 1), f.or(f.eq('b', 2), f.eq('c', 3))), 'a:1+(b:2,c:3)'],
    ];
    for (const [built, text] of cases) {
      assert.deepEqual(built.node, parseFilter(text), text);
    }
  });

  // The parser never writes a `$ne` beside another operator or key, so no API request reaches
  // these statements. Combining `$ne` statements into one `$nin` takes only the statements that
  // are a single `$ne`, and leaves the others, with every condition they carry, as they are.
  it('combines only statements that are a single `$ne`, keeping every other condition', function () {
    assert.deepEqual(
      combineNeFilters({
        $and: [
          { a: { $ne: 1 } },
          { a: { $ne: 2, $gt: 0 } },
          { a: { $ne: 3 }, b: 4 },
          { a: { $ne: 5 } },
        ],
      }),
      {
        $and: [{ a: { $ne: 2, $gt: 0 } }, { a: { $ne: 3 }, b: 4 }],
        a: { $nin: [1, 5] },
      },
    );
    assert.deepEqual(combineNeFilters({ $and: [{ a: { $ne: 1 } }, { a: { $ne: 2 } }], a: 3 }), {
      $and: [{ a: { $ne: 1 } }, { a: { $ne: 2 } }],
      a: 3,
    });
  });
});
