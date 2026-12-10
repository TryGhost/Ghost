import assert from 'node:assert/strict';
import ObjectId from 'bson-objectid';
import { appTokens, removeAppTokens } from '../../utils/app-reads';
import { agentProvider, fixtureManager, mockManager } from '../../utils/e2e-framework';

const models = require('../../../core/server/models');
const { waitForEmailStatus } = require('../../utils/batch-email-utils');
const configUtils = require('../../utils/config-utils');

// Apps get tokens from Better Auth's OAuth provider, so they work only under its engine
const isBetterAuth = configUtils.config.get('auth:engine') === 'better-auth';

type Agent = Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>> & {
  [method: string]: any;
};

type Resource = 'posts' | 'pages';

type Answer = {
  status: number;
  /** The refusal's code and message, when the write was refused */
  refusal?: [string, string];
  /** Everything the error says, when the answer is one */
  said?: string;
  body: any;
};

const IN_A_YEAR = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
const IN_TWO_YEARS = new Date(Date.now() + 2 * 365 * 24 * 60 * 60 * 1000).toISOString();

const notAllowedTo = (what: string): [string, string] => [
  'APP_NOT_ALLOWED',
  `Apps are not allowed to ${what}`,
];

const NO_CODE_INJECTION = notAllowedTo('change code injection');

const lacks = (scope: string): [string, string] => [
  'APP_SCOPE_REQUIRED',
  `This app was not approved for the ${scope} scope`,
];

// An app acting for the Owner is limited by its scopes alone, so it shows what each allows.
describe.skipIf(!isBetterAuth)('Post and page writes by an app acting for the Owner', function () {
  let agent: Agent;
  const knex = () => models.Base.knex;
  const tokenFor = appTokens(knex, () => fixtureManager.get('users', 0).id);

  beforeAll(async function () {
    agent = (await agentProvider.getAdminAPIAgent()) as Agent;
    await fixtureManager.init('users', 'newsletters', 'members:newsletters', 'tiers:extra');
  });

  beforeEach(function () {
    agent.clearCookies();
  });

  afterEach(function () {
    mockManager.restore();
  });

  afterAll(async function () {
    await removeAppTokens(knex());
  });

  async function answer(request: any, scopes: readonly string[]): Promise<Answer> {
    const response = await request.header('Authorization', await tokenFor(scopes));
    const error = response.body.errors?.[0];
    // Ghost rewords the refusal of a standard action, and gives the original as its context
    const reworded = error?.message.startsWith('Permission error');
    return {
      status: response.statusCode,
      body: response.body,
      ...(error
        ? {
            refusal: [error.code, reworded ? error.context : error.message],
            said: `${error.message} ${error.context}`,
          }
        : {}),
    };
  }

  /** A post or page as staff left it */
  async function existing(resource: Resource, fields: object = {}) {
    const model = await models.Post.add(
      { title: 'Written by staff', type: resource === 'posts' ? 'post' : 'page', ...fields },
      { context: { internal: true } },
    );
    return { id: model.id as string, updated_at: model.get('updated_at').toISOString() };
  }

  /** The id and `updated_at` an edit of a stored post sends */
  const currentOf = async (id: string) => ({
    id,
    updated_at: (await models.Post.findOne({ id, status: 'all' })).get('updated_at').toISOString(),
  });

  const stored = (id: string) =>
    models.Post.findOne({ id, status: 'all' }, { withRelated: ['authors', 'tiers'] });

  const idsOf = async (id: string, relation: 'authors' | 'tiers'): Promise<string[]> =>
    (await stored(id)).related(relation).map((each: { id: string }) => each.id);

  const emailOnly = async (id: string) =>
    Boolean((await knex()('posts_meta').where({ post_id: id }).first())?.email_only);

  /** Makes a stored post email-only, as staff left it */
  async function setEmailOnly(id: string) {
    await knex()('posts_meta').where({ post_id: id }).delete();
    await knex()('posts_meta').insert({
      id: ObjectId().toHexString(),
      post_id: id,
      email_only: true,
    });
  }

  const paidTier = async (): Promise<{ id: string }> =>
    knex()('products').where({ type: 'paid' }).first('id');

  for (const resource of ['posts', 'pages'] as const) {
    const one = resource === 'posts' ? 'post' : 'page';

    const create = (scopes: readonly string[], fields: object = {}) =>
      answer(
        agent.post(`${resource}/`).body({ [resource]: [{ title: 'By an app', ...fields }] }),
        scopes,
      );

    const edit = (
      scopes: readonly string[],
      target: { id: string; updated_at: string },
      fields: object,
    ) =>
      answer(
        agent
          .put(`${resource}/${target.id}/`)
          .body({ [resource]: [{ updated_at: target.updated_at, ...fields }] }),
        scopes,
      );

    describe(`The answer to a write of a ${one}`, function () {
      it('holds its id, updated_at and url for an app that can write it and not read it', async function () {
        const created = await create(['post:add'], { title: 'Not read back' });
        assert.equal(created.status, 201, JSON.stringify(created.body));
        const [written] = created.body[resource];
        assert.deepEqual(Object.keys(written).sort(), ['id', 'updated_at', 'url']);

        const edited = await edit(['post:edit'], written, { title: 'Nor this' });
        assert.equal(edited.status, 200, JSON.stringify(edited.body));
        assert.deepEqual(Object.keys(edited.body[resource][0]).sort(), ['id', 'updated_at', 'url']);
        assert.equal((await stored(written.id)).get('title'), 'Nor this');

        // Its stats are part of the whole post, so post:read_stats alone brings none
        const includes = 'tags,authors,tiers,email,count.clicks,count.signups,sentiment';
        const counted = await answer(
          agent.put(`${resource}/${written.id}/?include=${includes}`).body({
            [resource]: [
              { updated_at: edited.body[resource][0].updated_at, title: 'Nor its stats' },
            ],
          }),
          ['post:edit', 'post:read_stats'],
        );
        assert.equal(counted.status, 200, JSON.stringify(counted.body));
        assert.deepEqual(Object.keys(counted.body[resource][0]).sort(), [
          'id',
          'updated_at',
          'url',
        ]);
      });

      it('gives the page that previews it as its url, and its own page once it is published', async function () {
        const created = await create(['post:add']);
        const [draft] = created.body[resource];
        const model = await stored(draft.id);
        assert.ok(draft.url.endsWith(`/p/${model.get('uuid')}/`), draft.url);

        const published = await edit(['post:edit', 'post:set_status'], draft, {
          status: 'published',
        });
        assert.equal(published.status, 200, JSON.stringify(published.body));
        const { url } = published.body[resource][0];
        assert.ok(url.endsWith(`/${model.get('slug')}/`) && !url.includes('/p/'), url);
      });

      for (const read of ['post:read', 'post:browse']) {
        it(`holds the ${one} for an app approved for ${read} too`, async function () {
          const edited = await edit(['post:edit', read], await existing(resource), {
            title: 'Read back',
          });

          assert.equal(edited.status, 200, JSON.stringify(edited.body));
          assert.equal(edited.body[resource][0].title, 'Read back');
          assert.equal(edited.body[resource][0].status, 'draft');
        });
      }
    });

    describe(`The status of a ${one}`, function () {
      it('stays draft for an app approved for post:add alone', async function () {
        const created = await create(['post:add']);
        assert.equal(created.status, 201);
        assert.equal((await stored(created.body[resource][0].id)).get('status'), 'draft');

        for (const fields of [
          { status: 'published' },
          { status: 'scheduled', published_at: IN_A_YEAR },
        ]) {
          const refused = await create(['post:add'], fields);
          assert.equal(refused.status, 403);
          assert.deepEqual(refused.refusal, lacks('post:set_status'));
        }
      });

      it('is set on a new one by an app approved for post:set_status too', async function () {
        const created = await create(['post:add', 'post:set_status'], { status: 'published' });

        assert.equal(created.status, 201);
        assert.equal((await stored(created.body[resource][0].id)).get('status'), 'published');
      });

      it('is not changed by an app approved for post:edit alone', async function () {
        const draft = await existing(resource);
        const published = await existing(resource, { status: 'published' });

        for (const [target, fields] of [
          [draft, { status: 'published' }],
          [draft, { status: 'scheduled', published_at: IN_A_YEAR }],
          [published, { status: 'draft' }],
        ] as const) {
          const refused = await edit(['post:edit'], target, fields);
          assert.equal(refused.status, 403);
          assert.deepEqual(refused.refusal, lacks('post:set_status'));
        }
        assert.equal((await stored(draft.id)).get('status'), 'draft');
        assert.equal((await stored(published.id)).get('status'), 'published');
      });

      it('is changed by an app approved for post:set_status too', async function () {
        const scopes = ['post:edit', 'post:set_status'];
        const target = await existing(resource);

        const published = await edit(scopes, target, { status: 'published' });
        assert.equal(published.status, 200);
        const unpublished = await edit(scopes, published.body[resource][0], { status: 'draft' });
        assert.equal(unpublished.status, 200);
        const scheduled = await edit(scopes, unpublished.body[resource][0], {
          status: 'scheduled',
          published_at: IN_A_YEAR,
        });
        assert.equal(scheduled.status, 200);
        assert.equal((await stored(target.id)).get('status'), 'scheduled');
      });

      it('needs post:edit as well as post:set_status', async function () {
        const refused = await edit(['post:set_status'], await existing(resource), {
          status: 'published',
        });

        assert.equal(refused.status, 403);
        assert.deepEqual(refused.refusal, lacks('post:edit'));
      });

      it('can be sent back unchanged by an app approved for post:edit alone', async function () {
        for (const fields of [
          {},
          { status: 'published' },
          { status: 'scheduled', published_at: IN_A_YEAR },
        ]) {
          const target = await existing(resource, fields);
          const model = await stored(target.id);

          const edited = await edit(['post:edit'], target, {
            title: 'Retitled by an app',
            status: model.get('status'),
            published_at: model.get('published_at')?.toISOString() ?? null,
          });

          assert.equal(edited.status, 200, JSON.stringify(edited.body));
          assert.equal((await stored(target.id)).get('title'), 'Retitled by an app');
        }
      });
    });

    describe(`Who can read a ${one}`, function () {
      it('is the site default for an app approved for post:add alone', async function () {
        mockManager.mockSetting('default_content_visibility', 'members');

        for (const fields of [{}, { visibility: 'members' }]) {
          const created = await create(['post:add'], fields);
          assert.equal(created.status, 201, JSON.stringify(created.body));
          assert.equal((await stored(created.body[resource][0].id)).get('visibility'), 'members');
        }

        const refused = await create(['post:add'], { visibility: 'public' });
        assert.equal(refused.status, 403);
        assert.deepEqual(refused.refusal, lacks('post:set_access'));
      });

      it('is not changed by an app approved for post:edit alone', async function () {
        const target = await existing(resource);

        for (const fields of [
          { visibility: 'members' },
          { visibility: 'tiers', tiers: [await paidTier()] },
        ]) {
          const refused = await edit(['post:edit'], target, fields);
          assert.equal(refused.status, 403);
          assert.deepEqual(refused.refusal, lacks('post:set_access'));
        }
        assert.equal((await stored(target.id)).get('visibility'), 'public');
      });

      it('is changed by an app approved for post:set_access too', async function () {
        const scopes = ['post:edit', 'post:set_access'];
        const target = await existing(resource);
        const tier = await paidTier();

        const forMembers = await edit(scopes, target, { visibility: 'members' });
        assert.equal(forMembers.status, 200);
        const forTier = await edit(scopes, forMembers.body[resource][0], {
          visibility: 'tiers',
          tiers: [tier],
        });
        assert.equal(forTier.status, 200);
        assert.equal((await stored(target.id)).get('visibility'), 'tiers');
        assert.deepEqual(await idsOf(target.id, 'tiers'), [tier.id]);
      });

      it('keeps its tiers for an app approved for post:edit alone', async function () {
        const tier = await paidTier();
        const target = await existing(resource, { visibility: 'tiers', tiers: [tier] });

        const refused = await edit(['post:edit'], target, { tiers: [] });
        assert.equal(refused.status, 403);
        assert.deepEqual(refused.refusal, lacks('post:set_access'));

        const sentBack = await edit(['post:edit'], target, { visibility: 'tiers', tiers: [tier] });
        assert.equal(sentBack.status, 200);
        assert.deepEqual(await idsOf(target.id, 'tiers'), [tier.id]);
      });

      it('keeps its tiers when an app sends back the paid tiers a read lists', async function () {
        const tier = await paidTier();
        const target = await existing(resource, { visibility: 'tiers', tiers: [tier] });
        const free = await knex()('products').where({ type: 'free' }).first('id');
        await knex()('posts_products').insert({
          id: ObjectId().toHexString(),
          post_id: target.id,
          product_id: free.id,
          sort_order: 1,
        });

        const sentBack = await edit(['post:edit'], target, { visibility: 'tiers', tiers: [tier] });

        assert.equal(sentBack.status, 200, JSON.stringify(sentBack.body));
      });

      it('ignores tiers an app approved for post:edit alone sends for one anyone can read', async function () {
        const target = await existing(resource);

        const edited = await edit(['post:edit'], target, {
          title: 'Retitled by an app',
          tiers: [await paidTier()],
        });

        assert.equal(edited.status, 200);
        assert.equal((await stored(target.id)).get('title'), 'Retitled by an app');
        assert.deepEqual(await idsOf(target.id, 'tiers'), []);
      });

      it('are tiers that exist: a write creates none', async function () {
        const tiers = () => knex()('products').pluck('slug');
        const before = await tiers();

        // A tier named by an id no tier has is refused, and one named by no id is left out
        for (const [named, status] of [
          [{ id: '5ddc9141c35e7700383b2937' }, 422],
          [{ name: 'Made up', slug: 'made-up' }, 200],
        ] as const) {
          const answered = await edit(['post:edit', 'post:set_access'], await existing(resource), {
            visibility: 'tiers',
            tiers: [named],
          });
          assert.equal(answered.status, status, JSON.stringify(answered.body));
        }

        assert.deepEqual(await tiers(), before);
      });
    });

    describe(`The authors of a ${one}`, function () {
      const ownerId = () => fixtureManager.get('users', 0).id as string;
      const admin = () => fixtureManager.get('users', 1) as { id: string; email: string };

      it('are the acting staff user for an app approved for post:add alone', async function () {
        const created = await create(['post:add'], { authors: [{ id: ownerId() }] });
        assert.equal(created.status, 201);
        assert.deepEqual(await idsOf(created.body[resource][0].id, 'authors'), [ownerId()]);

        const refused = await create(['post:add'], { authors: [{ id: admin().id }] });
        assert.equal(refused.status, 403);
        assert.deepEqual(refused.refusal, lacks('post:set_authors'));
      });

      it('are not changed by an app approved for post:edit alone', async function () {
        const target = await existing(resource);

        for (const authors of [[{ id: admin().id }], [{ id: ownerId() }, { id: admin().id }]]) {
          const refused = await edit(['post:edit'], target, { authors });
          assert.equal(refused.status, 403);
          assert.deepEqual(refused.refusal, lacks('post:set_authors'));
        }
        assert.deepEqual(await idsOf(target.id, 'authors'), [ownerId()]);
      });

      it('can be sent back by an app approved for post:edit alone, by id or slug', async function () {
        const target = await existing(resource);
        const { slug } = await knex()('users').where({ id: ownerId() }).first('slug');

        for (const authors of [[{ id: ownerId() }], [{ slug }]]) {
          const edited = await edit(['post:edit'], await currentOf(target.id), { authors });
          assert.equal(edited.status, 200, JSON.stringify(edited.body));
        }
        assert.deepEqual(await idsOf(target.id, 'authors'), [ownerId()]);
      });

      it('are whom the id names, when an entry names another by slug as well', async function () {
        const target = await existing(resource);
        const { slug } = await knex()('users').where({ id: ownerId() }).first('slug');

        const refused = await edit(['post:edit'], target, { authors: [{ id: admin().id, slug }] });

        assert.equal(refused.status, 403);
        assert.deepEqual(refused.refusal, lacks('post:set_authors'));
        assert.deepEqual(await idsOf(target.id, 'authors'), [ownerId()]);
      });

      it('are changed by an app approved for post:set_authors too', async function () {
        const target = await existing(resource);

        const edited = await edit(['post:edit', 'post:set_authors'], target, {
          authors: [{ id: admin().id }, { id: ownerId() }],
        });

        assert.equal(edited.status, 200);
        assert.deepEqual(await idsOf(target.id, 'authors'), [admin().id, ownerId()]);
      });

      it('stay, with its tiers, when an app sends back the whole of what it read', async function () {
        const tiers: { id: string }[] = await knex()('products')
          .where({ type: 'paid' })
          .limit(2)
          .select('id');
        const authors = [{ id: admin().id }, { id: ownerId() }];
        const target = await existing(resource, { visibility: 'tiers', tiers, authors });

        const read = await answer(agent.get(`${resource}/${target.id}/?include=tiers,authors`), [
          'post:read',
        ]);
        const sentBack = await edit(['post:edit'], target, {
          ...read.body[resource][0],
          title: 'Retitled by an app',
        });

        assert.equal(tiers.length, 2);
        assert.equal(sentBack.status, 200, JSON.stringify(sentBack.body));
        assert.deepEqual(
          (await idsOf(target.id, 'tiers')).sort(),
          tiers.map(({ id }) => id).sort(),
        );
        assert.deepEqual(
          await idsOf(target.id, 'authors'),
          authors.map(({ id }) => id),
        );
      });

      it('are named by id or slug, and only staff users', async function () {
        const scopes = ['post:edit', 'post:set_authors'];
        const target = await existing(resource);

        // By email, whether or not it is the address of the post's author, or of anyone
        for (const email of [
          fixtureManager.get('users', 0).email,
          admin().email,
          'nobody@example.com',
        ]) {
          for (const held of [scopes, ['post:edit']]) {
            const byEmail = await edit(held, target, { authors: [email] });
            assert.equal(byEmail.status, 422);
            assert.match(byEmail.said ?? '', /Name each author by `id` or `slug`\./);
          }
        }

        const unknown = await edit(scopes, target, {
          authors: [{ id: '5ddc9141c35e7700383b2937' }],
        });
        assert.equal(unknown.status, 422);
        assert.match(unknown.said ?? '', /No staff user has the `id` or `slug`/);

        assert.deepEqual(await idsOf(target.id, 'authors'), [ownerId()]);
      });
    });

    describe(`The tags of a ${one}`, function () {
      const tagNamed = (name: string) => knex()('tags').where({ name }).first('id', 'name', 'slug');

      async function existingTag(name: string) {
        await models.Tag.add({ name }, { context: { internal: true } });
        return tagNamed(name) as Promise<{ id: string; name: string; slug: string }>;
      }

      const namesOf = async (id: string): Promise<string[]> =>
        (await models.Post.findOne({ id, status: 'all' }, { withRelated: ['tags'] }))
          .related('tags')
          .map((tag: { get(attr: string): string }) => tag.get('name'));

      it('are tags that exist, for an app approved for post:edit alone', async function () {
        const target = await existing(resource);
        const byId = await existingTag(`By id on a ${one}`);
        const byName = await existingTag(`By name on a ${one}`);
        const bySlug = await existingTag(`By slug on a ${one}`);

        const edited = await edit(['post:edit'], target, {
          tags: [{ id: byId.id }, byName.name, { slug: bySlug.slug }],
        });

        assert.equal(edited.status, 200, JSON.stringify(edited.body));
        assert.deepEqual(await namesOf(target.id), [byId.name, byName.name, bySlug.name]);

        // As an app reads them back: each tag with its id, name and slug
        const sentBack = await edit(['post:edit'], await currentOf(target.id), {
          tags: [byId, byName, bySlug],
        });
        assert.equal(sentBack.status, 200, JSON.stringify(sentBack.body));
      });

      it('come back from the write by id, name and slug, and whole with tag:read too', async function () {
        const target = await existing(resource);
        const { id, name, slug } = await existingTag(`Read back on a ${one}`);

        const edited = await edit(['post:edit', 'post:read'], target, { tags: [{ id }] });
        assert.equal(edited.status, 200, JSON.stringify(edited.body));
        assert.deepEqual(edited.body[resource][0].tags, [{ id, name, slug }]);

        const scopes = ['post:edit', 'post:read', 'tag:read'];
        const withRead = await edit(scopes, await currentOf(target.id), { tags: [{ id }] });
        assert.equal(withRead.status, 200, JSON.stringify(withRead.body));
        assert.equal(withRead.body[resource][0].tags[0].visibility, 'public');
      });

      it('are not created by an app approved for post:edit or post:add alone', async function () {
        const name = `Made up for a ${one}`;

        for (const refused of [
          await edit(['post:edit'], await existing(resource), { tags: [name] }),
          await edit(['post:edit'], await existing(resource), {
            tags: [{ name, slug: 'made-up' }],
          }),
          await edit(['post:edit'], await existing(resource), {
            tags: [{ id: '5ddc9141c35e7700383b2937', name }],
          }),
          await create(['post:add'], { tags: [name] }),
        ]) {
          assert.equal(refused.status, 403);
          assert.deepEqual(refused.refusal, lacks('tag:add'));
        }
        assert.equal(await tagNamed(name), undefined);
      });

      it('are created by an app approved for tag:add too', async function () {
        const name = `Created with a ${one}`;
        const target = await existing(resource);

        const edited = await edit(['post:edit', 'tag:add'], target, { tags: [name] });

        assert.equal(edited.status, 200);
        assert.deepEqual(await namesOf(target.id), [name]);
      });

      it('take no code injection from the write that creates them', async function () {
        const name = `Injected through a ${one}`;
        const target = await existing(resource);

        const edited = await edit(['post:edit', 'tag:add'], target, {
          tags: [{ name, codeinjection_head: '<script>app()</script>' }],
        });

        assert.equal(edited.status, 200, JSON.stringify(edited.body));
        assert.deepEqual(await namesOf(target.id), [name]);
        const created = await knex()('tags').where({ name }).first('id', 'codeinjection_head');
        assert.equal(created.codeinjection_head, null);

        // Nor does a tag that exists, from a write that names it: the tag keeps its own
        await knex()('tags').where({ name }).update({ codeinjection_head: '<!-- staff -->' });
        const other = await existing(resource);
        const attached = await edit(['post:edit'], other, {
          tags: [{ id: created.id, codeinjection_head: '<script>app()</script>' }],
        });
        assert.equal(attached.status, 200, JSON.stringify(attached.body));
        assert.deepEqual(await namesOf(other.id), [name]);
        const kept = await knex()('tags').where({ name }).first('codeinjection_head');
        assert.equal(kept.codeinjection_head, '<!-- staff -->');
      });

      it('are not renamed by an app approved for post:edit alone', async function () {
        const tag = await existingTag(`Kept on a ${one}`);

        for (const change of [{ name: 'Renamed' }, { slug: 'renamed' }]) {
          const refused = await edit(['post:edit'], await existing(resource), {
            tags: [{ id: tag.id, ...change }],
          });
          assert.equal(refused.status, 403);
          assert.deepEqual(refused.refusal, lacks('tag:edit'));
        }
        assert.deepEqual(await tagNamed(tag.name), tag);
      });

      it('are not renamed by an app approved for post:edit alone that names one in another case', async function () {
        const tag = await existingTag(`Cased on a ${one}`);

        // MySQL matches the tag whatever the case, which renames it, and SQLite matches none
        const matched = String(knex().client.config.client).startsWith('mysql');

        for (const tags of [[tag.name.toUpperCase()], [{ name: tag.name.toLowerCase() }]]) {
          const refused = await edit(['post:edit'], await existing(resource), { tags });
          assert.equal(refused.status, 403);
          assert.deepEqual(refused.refusal, lacks(matched ? 'tag:edit' : 'tag:add'));
        }
        assert.deepEqual(await tagNamed(tag.name), tag);

        const creating = await edit(['post:edit', 'tag:add'], await existing(resource), {
          tags: [tag.name.toUpperCase()],
        });
        if (matched) {
          assert.equal(creating.status, 403);
          assert.deepEqual(creating.refusal, lacks('tag:edit'));
        } else {
          assert.equal(creating.status, 200, JSON.stringify(creating.body));
        }
        assert.deepEqual(await tagNamed(tag.name), tag);
      });

      it('are attached as the save tidies them: by an untidy slug, and once when named twice', async function () {
        const target = await existing(resource);
        const tag = await existingTag(`Tidied on a ${one}`);

        const edited = await edit(['post:edit'], target, {
          tags: [
            { slug: tag.name },
            { name: tag.name },
            { name: tag.name.toUpperCase(), slug: 'again' },
          ],
        });

        assert.equal(edited.status, 200, JSON.stringify(edited.body));
        assert.deepEqual(await namesOf(target.id), [tag.name]);
        assert.deepEqual(await tagNamed(tag.name), tag);
      });

      it('are not created by renaming one and naming it as it was, without tag:add', async function () {
        const tag = await existingTag(`Renamed first on a ${one}`);

        const refused = await edit(['post:edit', 'tag:edit'], await existing(resource), {
          tags: [{ id: tag.id, name: `Renamed on a ${one}` }, { name: tag.name }],
        });

        assert.equal(refused.status, 403);
        assert.deepEqual(refused.refusal, lacks('tag:add'));
        assert.deepEqual(await tagNamed(tag.name), tag);
      });

      it('are renamed by an app approved for tag:edit too', async function () {
        const tag = await existingTag(`Before on a ${one}`);
        const name = `After on a ${one}`;

        const edited = await edit(['post:edit', 'tag:edit'], await existing(resource), {
          tags: [{ id: tag.id, name }],
        });

        assert.equal(edited.status, 200);
        assert.equal((await tagNamed(name))?.id, tag.id);
      });
    });

    describe(`A bulk edit of ${resource}`, function () {
      const bulk = (
        scopes: readonly string[],
        target: { id: string },
        action: string,
        meta?: object,
      ) =>
        answer(
          agent
            .put(`${resource}/bulk/?filter=${encodeURIComponent(`id:'${target.id}'`)}`)
            .body({ bulk: { action, ...(meta ? { meta } : {}) } }),
          scopes,
        );

      it('features and tags with tags that exist, for an app approved for post:edit alone', async function () {
        const target = await existing(resource);
        const tag = await models.Tag.add(
          { name: `Bulk tag for ${resource}` },
          { context: { internal: true } },
        );

        const featured = await bulk(['post:edit'], target, 'feature');
        assert.equal(featured.status, 200);
        assert.deepEqual(featured.body, {
          bulk: { meta: { stats: { successful: 1, unsuccessful: 0 } } },
        });
        assert.equal((await stored(target.id)).get('featured'), true);

        // However the tag is named, and named twice: by id, name, name in another case, and slug
        const name = tag.get('name') as string;
        for (const tags of [
          [{ id: tag.id }],
          [{ name }],
          [{ name: name.toUpperCase() }],
          [{ name: 'Named by its slug', slug: tag.get('slug') }],
          [{ name }, { name: name.toLowerCase(), slug: 'named-again' }],
        ]) {
          const tagged = await existing(resource);
          const answered = await bulk(['post:edit'], tagged, 'addTag', { tags });
          assert.equal(answered.status, 200, JSON.stringify(answered.body));
          const model = await models.Post.findOne(
            { id: tagged.id, status: 'all' },
            { withRelated: ['tags'] },
          );
          assert.deepEqual(
            model.related('tags').map((each: { id: string }) => each.id),
            [tag.id],
          );
        }
        assert.equal((await models.Tag.findOne({ id: tag.id })).get('name'), name);
      });

      it('does no more for an app approved for post:edit alone', async function () {
        const published = await existing(resource, { status: 'published' });
        const scheduled = await existing(resource, {
          status: 'scheduled',
          published_at: IN_A_YEAR,
        });
        await setEmailOnly(scheduled.id);
        const name = `Made up in bulk for ${resource}`;

        for (const [target, action, meta, scope] of [
          [published, 'unpublish', undefined, 'post:set_status'],
          [scheduled, 'unschedule', undefined, 'post:set_status'],
          [published, 'access', { visibility: 'paid' }, 'post:set_access'],
          [published, 'addTag', { tags: [{ name }] }, 'tag:add'],
          [published, 'addTag', { tags: [{ slug: 5 }] }, 'tag:add'],
        ] as const) {
          const refused = await bulk(['post:edit'], target, action, meta);
          assert.equal(refused.status, 403, action);
          assert.deepEqual(refused.refusal, lacks(scope));
        }
        // Unscheduling in bulk turns email-only off, which is not post:set_status's to change
        const unscheduling = await bulk(['post:edit', 'post:set_status'], scheduled, 'unschedule');
        assert.equal(unscheduling.status, 403);
        assert.deepEqual(unscheduling.refusal, lacks('post:send_newsletter'));
        // An action the check doesn't know, or none
        for (const body of [{ bulk: { action: 'archive' } }, {}]) {
          const refused = await answer(
            agent
              .put(`${resource}/bulk/?filter=${encodeURIComponent(`id:'${published.id}'`)}`)
              .body(body),
            ['post:edit', 'post:set_status'],
          );
          assert.equal(refused.status, 403, JSON.stringify(body));
          assert.deepEqual(refused.refusal, [
            'APP_NOT_ALLOWED',
            'Apps are not allowed to take this bulk action',
          ]);
        }
        assert.equal((await stored(published.id)).get('status'), 'published');
        assert.equal((await stored(published.id)).get('visibility'), 'public');
        assert.equal((await stored(scheduled.id)).get('status'), 'scheduled');
        assert.equal(await emailOnly(scheduled.id), true);
        assert.equal(await knex()('tags').where({ name }).first(), undefined);
      });

      it('does each for an app approved for its scope too', async function () {
        const published = await existing(resource, { status: 'published' });
        const name = `Created in bulk for ${resource}`;

        assert.equal(
          (
            await bulk(['post:edit', 'post:set_access'], published, 'access', {
              visibility: 'paid',
            })
          ).status,
          200,
        );
        assert.equal(
          (await bulk(['post:edit', 'tag:add'], published, 'addTag', { tags: [{ name }] })).status,
          200,
        );
        assert.equal(
          (await bulk(['post:edit', 'post:set_status'], published, 'unpublish')).status,
          200,
        );

        const scheduled = await existing(resource, {
          status: 'scheduled',
          published_at: IN_A_YEAR,
        });
        await setEmailOnly(scheduled.id);
        assert.equal(
          (
            await bulk(
              ['post:edit', 'post:set_status', 'post:send_newsletter'],
              scheduled,
              'unschedule',
            )
          ).status,
          200,
        );
        assert.equal((await stored(scheduled.id)).get('status'), 'draft');
        assert.equal(await emailOnly(scheduled.id), false);

        const model = await stored(published.id);
        assert.equal(model.get('status'), 'draft');
        assert.equal(model.get('visibility'), 'paid');
        assert.notEqual(await knex()('tags').where({ name }).first(), undefined);
      });
    });

    describe(`The code injection of a ${one}`, function () {
      const head = '<script>staff()</script>';

      it('is not set, changed or cleared by an app', async function () {
        const plain = await existing(resource);
        const injected = await existing(resource, { codeinjection_head: head });

        for (const [target, fields] of [
          [plain, { codeinjection_head: '<script>app()</script>' }],
          [plain, { codeinjection_foot: '<script>app()</script>' }],
          [injected, { codeinjection_head: '<script>app()</script>' }],
          [injected, { codeinjection_head: null }],
        ] as const) {
          const refused = await edit(['post:edit', 'post:set_status'], target, fields);
          assert.equal(refused.status, 403);
          assert.deepEqual(refused.refusal, NO_CODE_INJECTION);
        }
        const created = await create(['post:add'], {
          codeinjection_head: '<script>app()</script>',
        });
        assert.equal(created.status, 403);
        assert.deepEqual(created.refusal, NO_CODE_INJECTION);
        assert.equal((await stored(injected.id)).get('codeinjection_head'), head);
        assert.equal((await stored(plain.id)).get('codeinjection_head'), null);
      });

      it('can be sent back as it is', async function () {
        const injected = await existing(resource, { codeinjection_head: head });

        const edited = await edit(['post:edit'], injected, {
          title: 'Retitled by an app',
          codeinjection_head: head,
          codeinjection_foot: null,
        });

        assert.equal(edited.status, 200, JSON.stringify(edited.body));
        assert.equal((await stored(injected.id)).get('codeinjection_head'), head);
      });

      it('can be sent back as an app read it, when it links to the site', async function () {
        const linked = `<script src="${configUtils.config.get('url')}/assets/staff.js"></script>`;
        const injected = await existing(resource, { codeinjection_head: linked });

        const read = await answer(agent.get(`${resource}/${injected.id}/`), ['post:read']);
        const edited = await edit(['post:edit'], injected, {
          title: 'Retitled by an app',
          codeinjection_head: read.body[resource][0].codeinjection_head,
        });

        assert.equal(edited.status, 200, JSON.stringify(edited.body));
        assert.equal((await stored(injected.id)).get('codeinjection_head'), linked);
      });
    });

    describe(`The content of a ${one}`, function () {
      const mobiledoc = (text: string) =>
        JSON.stringify({
          version: '0.3.1',
          ghostVersion: '4.0',
          atoms: [],
          cards: [
            ['image', { src: `${configUtils.config.get('url')}/content/images/2026/12/a.png` }],
          ],
          markups: [],
          sections: [
            [10, 0],
            [1, 'p', [[0, [], 0, text]]],
          ],
        });

      /** A post from before Ghost stored Lexical, whose body is still mobiledoc */
      async function legacy() {
        const target = await existing(resource);
        await knex()('posts')
          .where({ id: target.id })
          .update({
            lexical: null,
            mobiledoc: mobiledoc('Staff wrote this').replaceAll(
              configUtils.config.get('url'),
              '__GHOST_URL__',
            ),
          });
        return target;
      }

      const mobiledocOf = async (id: string): Promise<string | null> =>
        (await knex()('posts').where({ id }).first('mobiledoc')).mobiledoc;

      it('is not rebuilt from HTML or mobiledoc by an app', async function () {
        const target = await legacy();
        const put = (query: string, fields: object = {}) =>
          answer(
            agent
              .put(`${resource}/${target.id}/${query}`)
              .body({ [resource]: [{ updated_at: target.updated_at, ...fields }] }),
            ['post:edit'],
          );

        for (const [query, fields, what] of [
          ['?source=html', { html: '<p>From an app</p>' }, 'use the source parameter'],
          ['?force_rerender=true', {}, 'use the force_rerender parameter'],
          ['?convert_to_lexical=true', {}, 'use the convert_to_lexical parameter'],
          ['', { mobiledoc: mobiledoc('An app wrote this') }, 'change a mobiledoc body'],
        ] as const) {
          const refused = await put(query, fields);
          assert.equal(refused.status, 403, query);
          assert.deepEqual(refused.refusal, notAllowedTo(what));
        }
        const created = await answer(
          agent
            .post(`${resource}/?source=html`)
            .body({ [resource]: [{ title: 'x', html: '<p>y</p>' }] }),
          ['post:add'],
        );
        assert.deepEqual(created.refusal, notAllowedTo('use the source parameter'));
        assert.match((await mobiledocOf(target.id)) ?? '', /Staff wrote this/);
      });

      it('keeps a mobiledoc body an app sends back as it read it', async function () {
        const scopes = ['post:read', 'post:edit'];
        const target = await legacy();

        const read = await answer(agent.get(`${resource}/${target.id}/?formats=mobiledoc`), scopes);
        assert.equal(read.status, 200);
        assert.match(read.body[resource][0].mobiledoc, /Staff wrote this/);
        const edited = await edit(scopes, read.body[resource][0], {
          title: 'Retitled by an app',
          mobiledoc: read.body[resource][0].mobiledoc,
        });

        assert.equal(edited.status, 200, JSON.stringify(edited.body));
        assert.equal((await stored(target.id)).get('title'), 'Retitled by an app');
        assert.match((await mobiledocOf(target.id)) ?? '', /Staff wrote this/);
      });
    });

    describe(`The date of a scheduled ${one}`, function () {
      it('is not moved by an app approved for post:edit alone', async function () {
        for (const publishedAt of [IN_TWO_YEARS, null]) {
          const target = await existing(resource, {
            status: 'scheduled',
            published_at: IN_A_YEAR,
          });

          const refused = await edit(['post:edit'], target, { published_at: publishedAt });

          assert.equal(refused.status, 403, String(publishedAt));
          assert.deepEqual(refused.refusal, lacks('post:set_status'));
          assert.equal(
            (await stored(target.id)).get('published_at').getFullYear(),
            new Date(IN_A_YEAR).getFullYear(),
          );
        }
      });

      it('is kept when sent in another form by an app approved for post:edit alone', async function () {
        const target = await existing(resource, { status: 'scheduled', published_at: IN_A_YEAR });
        const date = (await stored(target.id)).get('published_at') as Date;
        const offset = new Date(date.getTime() + 60 * 60 * 1000)
          .toISOString()
          .replace('Z', '+01:00');
        // Within the second Ghost stores
        const later = new Date(date.getTime() + 500).toISOString();

        for (const publishedAt of [offset, later]) {
          const edited = await edit(['post:edit'], target, {
            title: 'Retitled by an app',
            published_at: publishedAt,
          });

          assert.equal(edited.status, 200, `${publishedAt}: ${JSON.stringify(edited.body)}`);
          assert.deepEqual((await stored(target.id)).get('published_at'), date);
          target.updated_at = edited.body[resource][0].updated_at;
        }
      });

      it('is moved by an app approved for post:set_status too', async function () {
        const target = await existing(resource, { status: 'scheduled', published_at: IN_A_YEAR });

        const moved = await edit(['post:edit', 'post:set_status'], target, {
          published_at: IN_TWO_YEARS,
        });

        assert.equal(moved.status, 200);
        assert.equal(
          (await stored(target.id)).get('published_at').getFullYear(),
          new Date(IN_TWO_YEARS).getFullYear(),
        );
      });
    });
  }
  describe('Emailing a post', function () {
    const publishing = ['post:edit', 'post:set_status'];
    const sending = [...publishing, 'post:send_newsletter'];
    const newsletter = () => fixtureManager.get('newsletters', 0);

    const edit = (
      scopes: readonly string[],
      target: { id: string; updated_at: string },
      fields: object,
      query = '',
    ) =>
      answer(
        agent
          .put(`posts/${target.id}/${query}`)
          .body({ posts: [{ updated_at: target.updated_at, ...fields }] }),
        scopes,
      );

    /** A post staff gave a newsletter, to go out when it is published */
    async function withNewsletter(fields: object = {}) {
      const target = await existing('posts', fields);
      await knex()('posts').where({ id: target.id }).update({ newsletter_id: newsletter().id });
      return target;
    }

    const emailsOf = (id: string) => knex()('emails').where({ post_id: id });

    it('is refused an app that names a newsletter without post:send_newsletter', async function () {
      const target = await existing('posts');

      const refused = await edit(
        publishing,
        target,
        { status: 'published' },
        `?newsletter=${newsletter().slug}`,
      );

      assert.equal(refused.status, 403);
      assert.deepEqual(refused.refusal, lacks('post:send_newsletter'));
      assert.equal((await stored(target.id)).get('status'), 'draft');
      assert.deepEqual(await emailsOf(target.id), []);
    });

    it('is refused an app that publishes a scheduled post staff gave a newsletter', async function () {
      const target = await withNewsletter({ status: 'scheduled', published_at: IN_A_YEAR });

      for (const fields of [{ status: 'published' }, { published_at: IN_TWO_YEARS }]) {
        const refused = await edit(publishing, target, fields);
        assert.equal(refused.status, 403);
        assert.deepEqual(refused.refusal, lacks('post:send_newsletter'));
      }
      assert.equal((await stored(target.id)).get('status'), 'scheduled');
      assert.deepEqual(await emailsOf(target.id), []);
    });

    it('leaves such a post editable, and unscheduled by an app with post:set_status', async function () {
      const target = await withNewsletter({ status: 'scheduled', published_at: IN_A_YEAR });

      const retitled = await edit(['post:edit'], target, { title: 'Retitled by an app' });
      assert.equal(retitled.status, 200);
      const unscheduled = await edit(publishing, retitled.body.posts[0], { status: 'draft' });
      assert.equal(unscheduled.status, 200);
      assert.equal((await stored(target.id)).get('status'), 'draft');
    });

    it('is refused an app that names an audience alone without post:send_newsletter', async function () {
      const target = await existing('posts');

      const refused = await edit(publishing, target, {}, '?email_segment=status:free');

      assert.equal(refused.status, 403);
      assert.deepEqual(refused.refusal, lacks('post:send_newsletter'));
    });

    it('keeps its newsletter and audience when an app names others in the body', async function () {
      const scheduled = await withNewsletter({ status: 'scheduled', published_at: IN_A_YEAR });
      const draft = await existing('posts');
      const other = fixtureManager.get('newsletters', 1);

      for (const target of [scheduled, draft]) {
        const edited = await edit(['post:edit'], target, {
          title: 'Retitled by an app',
          newsletter_id: other.id,
          email_recipient_filter: 'status:free',
        });
        assert.equal(edited.status, 200);
      }

      assert.equal((await stored(scheduled.id)).get('newsletter_id'), newsletter().id);
      assert.equal((await stored(scheduled.id)).get('email_recipient_filter'), 'all');
      assert.equal((await stored(draft.id)).get('newsletter_id'), null);
      assert.equal((await stored(draft.id)).get('email_recipient_filter'), 'all');
    });

    it('is refused an app that makes a post email-only without post:send_newsletter', async function () {
      const refused = await edit(publishing, await existing('posts'), { email_only: true });
      assert.equal(refused.status, 403);
      assert.deepEqual(refused.refusal, lacks('post:send_newsletter'));

      const created = await answer(
        agent.post('posts/').body({ posts: [{ title: 'Email only', email_only: true }] }),
        ['post:add'],
      );
      assert.equal(created.status, 403);
      assert.deepEqual(created.refusal, lacks('post:send_newsletter'));
    });

    it('stays as it is on a scheduled post for an app without post:set_status', async function () {
      const target = await withNewsletter({ status: 'scheduled', published_at: IN_A_YEAR });
      const emailing = ['post:edit', 'post:send_newsletter'];

      const refused = await edit(emailing, target, { email_only: true });
      assert.equal(refused.status, 403);
      assert.deepEqual(refused.refusal, lacks('post:set_status'));
      assert.equal(await emailOnly(target.id), false);

      const changed = await edit([...emailing, 'post:set_status'], target, { email_only: true });
      assert.equal(changed.status, 200, JSON.stringify(changed.body));
      assert.equal(await emailOnly(target.id), true);
    });

    it('goes out for an app approved for post:send_newsletter too', async function () {
      mockManager.mockMailgun();
      const target = await existing('posts');

      const published = await edit(
        sending,
        target,
        { status: 'published' },
        `?newsletter=${newsletter().slug}`,
      );

      assert.equal(published.status, 200, JSON.stringify(published.body));
      const [email] = await emailsOf(target.id);
      assert.equal((await waitForEmailStatus(email.id)).get('status'), 'submitted');
    });

    it('answers an app that can’t read the post with the web version of an email-only post', async function () {
      mockManager.mockMailgun();
      const target = await existing('posts');

      const sent = await edit(
        sending,
        target,
        { status: 'published', email_only: true },
        `?newsletter=${newsletter().slug}`,
      );

      assert.equal(sent.status, 200, JSON.stringify(sent.body));
      const { uuid } = await knex()('posts').where({ id: target.id }).first('uuid');
      assert.ok(sent.body.posts[0].url.endsWith(`/email/${uuid}/`), sent.body.posts[0].url);
      const [email] = await emailsOf(target.id);
      await waitForEmailStatus(email.id);
    });

    it('is not sent again by publishing the post again, which needs post:set_status alone', async function () {
      mockManager.mockMailgun();
      const sent = await edit(
        sending,
        await existing('posts'),
        { status: 'published' },
        `?newsletter=${newsletter().slug}`,
      );
      let current = sent.body.posts[0];
      const { id } = current;
      const [email] = await emailsOf(id);
      await waitForEmailStatus(email.id);

      for (const status of ['draft', 'published']) {
        const edited = await edit(publishing, current, { status });
        assert.equal(edited.status, 200, JSON.stringify(edited.body));
        current = edited.body.posts[0];
      }
      assert.equal((await emailsOf(id)).length, 1);

      // An email that is waiting or failed would go out with the post
      for (const status of ['pending', 'failed']) {
        current = (await edit(publishing, current, { status: 'draft' })).body.posts[0];
        await knex()('emails').where({ id: email.id }).update({ status });

        const refused = await edit(publishing, current, { status: 'published' });
        assert.equal(refused.status, 403, status);
        assert.deepEqual(refused.refusal, lacks('post:send_newsletter'));
      }
    });

    it('stays email-only for an app that sends the post back as it is', async function () {
      const target = await existing('posts', { posts_meta: { email_only: true } });

      const sentBack = await edit(['post:edit'], target, { email_only: true, title: 'Retitled' });
      assert.equal(sentBack.status, 200, JSON.stringify(sentBack.body));

      const refused = await edit(publishing, sentBack.body.posts[0], { email_only: false });
      assert.equal(refused.status, 403);
      assert.deepEqual(refused.refusal, lacks('post:send_newsletter'));
    });
  });
  describe('The answer to a tag write', function () {
    const createTag = (scopes: readonly string[], name: string) =>
      answer(agent.post('tags/').body({ tags: [{ name }] }), scopes);

    it('holds its id, name and slug for an app that can write tags and not read them', async function () {
      const created = await createTag(['tag:add'], 'Not read back');
      assert.equal(created.status, 201, JSON.stringify(created.body));
      const [tag] = created.body.tags;
      assert.deepEqual(Object.keys(tag).sort(), ['id', 'name', 'slug']);

      const edited = await answer(
        agent.put(`tags/${tag.id}/`).body({ tags: [{ description: 'Nor this' }] }),
        ['tag:edit'],
      );
      assert.equal(edited.status, 200, JSON.stringify(edited.body));
      assert.deepEqual(edited.body.tags, [tag]);
      const row = await knex()('tags').where({ id: tag.id }).first('description');
      assert.equal(row.description, 'Nor this');
    });

    for (const read of ['tag:read', 'tag:browse']) {
      it(`holds the tag for an app approved for ${read} too`, async function () {
        const created = await createTag(['tag:add', read], `Read back with ${read}`);

        assert.equal(created.status, 201, JSON.stringify(created.body));
        assert.equal(created.body.tags[0].visibility, 'public');
      });
    }
  });

  describe('The code injection of a tag', function () {
    const head = '<script>staff()</script>';
    const scopes = ['tag:add', 'tag:edit'];

    const tagWith = async (name: string, fields: object = {}): Promise<string> =>
      (await models.Tag.add({ name, ...fields }, { context: { internal: true } })).id;

    const editTag = (id: string, fields: object) =>
      answer(agent.put(`tags/${id}/`).body({ tags: [fields] }), scopes);

    const headOf = async (id: string) =>
      (await knex()('tags').where({ id }).first('codeinjection_head')).codeinjection_head;

    it('is not set, changed or cleared by an app', async function () {
      const plain = await tagWith('A plain tag');
      const injected = await tagWith('An injected tag', { codeinjection_head: head });

      for (const [id, fields] of [
        [plain, { codeinjection_head: '<script>app()</script>' }],
        [plain, { codeinjection_foot: '<script>app()</script>' }],
        [injected, { codeinjection_head: null }],
      ] as const) {
        const refused = await editTag(id, fields);
        assert.equal(refused.status, 403);
        assert.deepEqual(refused.refusal, NO_CODE_INJECTION);
      }
      const created = await answer(
        agent
          .post('tags/')
          .body({ tags: [{ name: 'Injected by an app', codeinjection_head: head }] }),
        scopes,
      );
      assert.equal(created.status, 403);
      assert.deepEqual(created.refusal, NO_CODE_INJECTION);
      assert.equal(await headOf(plain), null);
      assert.equal(await headOf(injected), head);
    });

    it('stays as it is when an app edits or creates a tag', async function () {
      const injected = await tagWith('A tag to rename', { codeinjection_head: head });

      const renamed = await editTag(injected, { name: 'Renamed by an app' });
      assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
      const sentBack = await editTag(injected, {
        description: 'Described by an app',
        codeinjection_head: head,
        codeinjection_foot: null,
      });
      assert.equal(sentBack.status, 200, JSON.stringify(sentBack.body));
      assert.equal(await headOf(injected), head);

      const created = await answer(
        agent.post('tags/').body({ tags: [{ name: 'Created by an app' }] }),
        scopes,
      );
      assert.equal(created.status, 201);
    });

    it('can be sent back as an app read it, when it links to the site', async function () {
      const linked = `<script src="${configUtils.config.get('url')}/assets/staff.js"></script>`;
      const injected = await tagWith('A tag that links to the site', {
        codeinjection_head: linked,
      });
      const before = await headOf(injected);

      const read = await answer(agent.get(`tags/${injected}/`), ['tag:read']);
      const sentBack = await editTag(injected, {
        description: 'Described by an app',
        codeinjection_head: read.body.tags[0].codeinjection_head,
      });

      assert.equal(read.body.tags[0].codeinjection_head, linked);
      assert.equal(sentBack.status, 200, JSON.stringify(sentBack.body));
      assert.equal(await headOf(injected), before);
    });

    it('is not set on a tag a bulk edit creates', async function () {
      const target = await existing('posts');
      const name = 'Injected in bulk';

      const refused = await answer(
        agent.put(`posts/bulk/?filter=${encodeURIComponent(`id:'${target.id}'`)}`).body({
          bulk: { action: 'addTag', meta: { tags: [{ name, codeinjection_head: head }] } },
        }),
        ['post:edit', 'tag:add'],
      );

      assert.equal(refused.status, 403);
      assert.deepEqual(refused.refusal, NO_CODE_INJECTION);
      assert.equal(await knex()('tags').where({ name }).first(), undefined);
    });

    it('is not taken for a tag a bulk edit names without an id', async function () {
      const target = await existing('posts');
      const name = 'Named in bulk';
      const plain = await tagWith(name);

      const refused = await answer(
        agent.put(`posts/bulk/?filter=${encodeURIComponent(`id:'${target.id}'`)}`).body({
          bulk: { action: 'addTag', meta: { tags: [{ name, codeinjection_head: head }] } },
        }),
        ['post:edit', 'tag:add'],
      );
      assert.equal(refused.status, 403);
      assert.deepEqual(refused.refusal, NO_CODE_INJECTION);

      const byId = await answer(
        agent.put(`posts/bulk/?filter=${encodeURIComponent(`id:'${target.id}'`)}`).body({
          bulk: { action: 'addTag', meta: { tags: [{ id: plain, codeinjection_head: head }] } },
        }),
        ['post:edit'],
      );
      assert.equal(byId.status, 200);
      assert.equal(await headOf(plain), null);
    });
  });
});
