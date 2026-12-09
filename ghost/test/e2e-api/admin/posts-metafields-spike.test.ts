import assert from 'node:assert/strict';
import { NamespaceSchema } from '@tryghost/metafield-types/identity';

// Throwaway spike: posts as a second resource with metafields, driven through the core the way
// a posts API would, to find where the members-shaped parts stop it.

const { agentProvider, fixtureManager, mockManager } = require('../../utils/e2e-framework');
const models = require('../../../core/server/models');
const { knex } = require('../../../core/server/data/db');

const CUSTOM = NamespaceSchema.parse('custom');
const SHOP = NamespaceSchema.parse('shop');
const GHOST = { kind: 'ghost' } as const;
const SHOP_APP = { kind: 'app', installationId: '6600000000000000000000f1' } as const;

function postMetafields(): typeof import('../../../core/server/services/posts-metafields').default.service {
  return require('../../../core/server/services/posts-metafields').default.service;
}

describe('Posts metafields (spike)', function () {
  let adminAgent: any;
  let contentAPIAgent: any;
  let ownerId: string;
  let postId: string;
  let otherPostId: string;

  async function definePostField(name: string, extra: Record<string, unknown> = {}) {
    const [field] = await postMetafields().definitions.add(GHOST, { actor: null }, CUSTOM, [
      { name, type: 'short_text', ...extra },
    ]);
    return field;
  }

  async function writePostValues(id: string, values: unknown) {
    const { values: service } = postMetafields();
    const writes = await service.planWrite(service.unwrapWire(values), GHOST);
    await service.applyWrite(id, writes, {
      writtenBy: { type: 'user', id: ownerId },
      source: 'admin',
    });
  }

  beforeAll(async function () {
    ({ adminAgent, contentAPIAgent } = await agentProvider.getAgentsForMembers());
    await fixtureManager.init('posts', 'api_keys');
    await adminAgent.loginAsOwner();
    await contentAPIAgent.authenticate();
    ownerId = (await models.User.getOwnerUser()).id;
    const published = await knex('posts')
      .where({ status: 'published', type: 'post' })
      .orderBy('id')
      .limit(2);
    postId = published[0].id;
    otherPostId = published[1].id;
  });

  afterEach(async function () {
    mockManager.restore();
    await knex('posts_metafield_values').del();
    await knex('posts_metafields').del();
  });

  describe('Definitions', function () {
    it('defines, lists, renames, archives, reorders and deletes a post field', async function () {
      const { definitions } = postMetafields();
      const reading = await definePostField('Reading time');
      const series = await definePostField('Series');
      assert.equal(reading.key, 'reading_time');

      const listed = await definitions.browse({ namespace: CUSTOM }, GHOST);
      assert.deepEqual(
        listed.map(({ key }) => key),
        ['reading_time', 'series'],
      );

      const { next } = await definitions.edit(GHOST, { actor: null }, CUSTOM, reading.key, {
        name: 'Minutes to read',
      });
      assert.equal(next.name, 'Minutes to read');

      await definitions.reorder(GHOST, { actor: null }, CUSTOM, [
        { key: series.key },
        { key: reading.key },
      ]);
      assert.deepEqual(
        (await definitions.browse({ namespace: CUSTOM }, GHOST)).map(({ key }) => key),
        ['series', 'reading_time'],
      );

      await definitions.edit(GHOST, { actor: null }, CUSTOM, reading.key, { status: 'archived' });
      await definitions.destroy(GHOST, { actor: null }, CUSTOM, reading.key);
      assert.deepEqual(
        (await definitions.browse({ namespace: CUSTOM }, GHOST)).map(({ key }) => key),
        ['series'],
      );
    });

    it('refuses a member level on a resource whose records are not members', async function () {
      await assert.rejects(definePostField('Paywall note', { access: { member: 'read' } }), {
        errorType: 'ValidationError',
      });
    });

    it('lets only the owner of an app namespace define fields there', async function () {
      const { namespaces, definitions } = postMetafields();
      namespaces.register({ namespace: SHOP, owner: SHOP_APP, limits: [], grants: [] });
      try {
        await assert.rejects(
          definitions.add(GHOST, { actor: null }, SHOP, [{ name: 'Sku', type: 'short_text' }]),
          { errorType: 'NoPermissionError' },
        );
        const [sku] = await definitions.add(SHOP_APP, { actor: null }, SHOP, [
          { name: 'Sku', type: 'short_text' },
        ]);
        assert.equal(sku.namespace, 'shop');
        assert.deepEqual(await definitions.browse({ namespace: SHOP }, GHOST), []);
      } finally {
        namespaces.unregister(SHOP);
      }
    });

    it('keeps post fields and member fields apart', async function () {
      await definePostField('Reading time');
      const members = require('../../../core/server/services/members-metafields').booted();
      assert.deepEqual(await members.definitions.browse({ namespace: CUSTOM }, GHOST), []);
    });
  });

  describe('Values', function () {
    it('writes and reads back a post value', async function () {
      await definePostField('Reading time');
      await writePostValues(postId, { custom: { reading_time: '5 min' } });

      const read = await postMetafields().values.getValuesFor(postId, GHOST);
      assert.deepEqual(read, { custom: { reading_time: '5 min' } });
    });

    it('gives members and the public nothing of a post', async function () {
      await definePostField('Reading time');
      await writePostValues(postId, { custom: { reading_time: '5 min' } });

      const { values } = postMetafields();
      assert.equal(await values.getValuesFor(postId, { kind: 'member' }), undefined);
      assert.equal(await values.getValuesFor(postId, { kind: 'anonymous' }), undefined);
    });

    it('refuses a member writing a post value, as a field they cannot see', async function () {
      await definePostField('Reading time');
      const { values } = postMetafields();
      await assert.rejects(
        values.planWrite(values.unwrapWire({ custom: { reading_time: '5 min' } }), {
          kind: 'member',
        }),
        { errorType: 'ValidationError' },
      );
    });

    it('refuses an unknown post field in custom fields copy', async function () {
      const { values } = postMetafields();
      // A gap, pinned as it is: the core's copy is the members product's.
      await assert.rejects(values.planWrite(values.unwrapWire({ custom: { nope: 'x' } }), GHOST), {
        message: 'Unknown custom field: custom.nope',
      });
    });

    it('removes a post value when the post is deleted', async function () {
      await definePostField('Reading time');
      await writePostValues(otherPostId, { custom: { reading_time: '9 min' } });

      await adminAgent.delete(`posts/${otherPostId}/`).expectStatus(204);
      const rows = await knex('posts_metafield_values').where('post_id', otherPostId);
      assert.equal(rows.length, 0);
    });
  });

  describe('Filters', function () {
    const byReadingTime = encodeURIComponent(
      "metafields.identity:'custom.reading_time'+metafields.value:'5 min'",
    );

    it('filters posts by a field value in the Admin API', async function () {
      await definePostField('Reading time');
      await writePostValues(postId, { custom: { reading_time: '5 min' } });

      const { body } = await adminAgent.get(`posts/?filter=${byReadingTime}`);
      assert.ok(body.posts, JSON.stringify(body));
      assert.deepEqual(
        body.posts.map(({ id }: { id: string }) => id),
        [postId],
      );
    });

    it('filters posts in the Content API by a field the public cannot read', async function () {
      await definePostField('Reading time');
      await writePostValues(postId, { custom: { reading_time: '5 min' } });

      const { body } = await contentAPIAgent
        .get(`posts/?filter=${byReadingTime}`)
        .expectStatus(200);
      // A gap, pinned as it is: the public can tell which posts hold a value nobody granted them.
      assert.deepEqual(
        body.posts.map(({ id }: { id: string }) => id),
        [postId],
      );
    });
  });
});
