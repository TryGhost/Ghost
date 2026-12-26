import assert from 'node:assert/strict';

const testUtils = require('../../utils');
const models = require('../../../core/server/models');

describe('Member Model: search', function () {
  beforeAll(testUtils.teardownDb);
  beforeAll(testUtils.setup());
  afterAll(testUtils.teardownDb);

  beforeAll(async function () {
    for (const member of [
      { name: 'Bob_Smith', email: 'bob@example.com' },
      { name: 'xBobxSmith', email: 'other@example.com' },
      { name: 'Rate 100%!', email: 'under_score@example.com' },
      { name: 'Rate 1000', email: 'underxscore@example.com' },
    ]) {
      await models.Member.add({ ...member, email_disabled: false }, testUtils.context.internal);
    }
  });

  async function search(query: string) {
    const { data } = await models.Member.findPage({ search: query, order: 'email asc' });
    return data.map((member: { get(key: 'name'): string }) => member.get('name'));
  }

  it('matches case-insensitive substrings of names and emails', async function () {
    assert.deepEqual(await search('bob'), ['Bob_Smith', 'xBobxSmith']);
    assert.deepEqual(await search('OTHER@'), ['xBobxSmith']);
  });

  it('matches literal underscores in names and emails', async function () {
    assert.deepEqual(await search('Bob_Smith'), ['Bob_Smith']);
    assert.deepEqual(await search('_'), ['Bob_Smith', 'Rate 100%!']);
  });

  it('matches a literal percent sign', async function () {
    assert.deepEqual(await search('100%'), ['Rate 100%!']);
    assert.deepEqual(await search('%'), ['Rate 100%!']);
  });

  it('matches the escape character literally', async function () {
    assert.deepEqual(await search('!'), ['Rate 100%!']);
  });
});
