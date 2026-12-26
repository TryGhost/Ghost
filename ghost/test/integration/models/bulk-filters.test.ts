import assert from 'node:assert/strict';
import { byNQL } from '../../../core/server/models/base/plugins/bulk-filters';
import { parseCondition } from '../../../core/server/lib/filters';

const testUtils = require('../../utils');
const models = require('../../../core/server/models');
const { knex } = require('../../../core/server/data/db');

describe('Bulk filters: byNQL', function () {
  beforeAll(testUtils.teardownDb);
  beforeAll(testUtils.setup('users:roles', 'posts', 'members'));
  afterAll(testUtils.teardownDb);

  it('edits the rows with a value that is neither empty nor excluded', async function () {
    const { id: postId } = await knex('posts').orderBy('id').first('id');
    const [member1, member2] = await knex('members').orderBy('id').limit(2).pluck('id');
    const comment = (memberId: string | null) => ({
      id: models.Base.Model.generateId(),
      post_id: postId,
      member_id: memberId,
      status: 'published',
      html: '<p>Comment</p>',
      created_at: new Date(),
      updated_at: new Date(),
    });
    const [c1, c2, c3] = [comment(null), comment(member1), comment(member2)];
    await knex('comments').insert([c1, c2, c3]);

    await models.Comment.bulkEditWhere({
      data: { status: 'hidden' },
      where: await byNQL(parseCondition(`member_id:-null+member_id:-'${member1}'`)),
    });

    assert.deepEqual(await knex('comments').where('status', 'hidden').pluck('id'), [c3.id]);
  });
});
