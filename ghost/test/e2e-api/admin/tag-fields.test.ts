import assert from 'node:assert/strict';
import { tags } from '../../../core/server/api/endpoints/utils/serializers/output/schemas/api-contracts/admin';

const { agentProvider, fixtureManager } = require('../../utils/e2e-framework');

type Agent = {
  get(path: string): any;
  post(path: string): any;
  put(path: string): any;
  loginAsOwner(): Promise<void>;
};

// Tag records are strict objects, so parsing a response fails on any tag field missing from the
// record
const query = (include: readonly string[]) =>
  include.length ? `?include=${include.join(',')}` : '';

const everyField = {
  name: '#Every field',
  slug: 'every-field',
  description: 'A description',
  feature_image: 'https://example.com/feature.jpg',
  og_image: 'https://example.com/og.jpg',
  og_title: 'OG title',
  og_description: 'OG description',
  twitter_image: 'https://example.com/twitter.jpg',
  twitter_title: 'Twitter title',
  twitter_description: 'Twitter description',
  meta_title: 'Meta title',
  meta_description: 'Meta description',
  codeinjection_head: '<style></style>',
  codeinjection_foot: '<script></script>',
  canonical_url: 'https://example.com/canonical',
  accent_color: '#ff0000',
};

describe('Tag fields in Admin API responses', function () {
  let agent: Agent;

  beforeAll(async function () {
    agent = await agentProvider.getAdminAPIAgent();
    await fixtureManager.init('posts');
    await agent.loginAsOwner();
  });

  for (const include of [[], [...tags.INCLUDES]]) {
    const named = include.length ? ` with ${include}` : '';

    it(`returns tags as their record declares${named}`, async function () {
      const { body } = await agent.get(`tags/${query(include)}`).expectStatus(200);

      assert(body.tags.length > 1);
      tags.responsesFor({ include }).browse.parse(body);
    });

    it(`returns a tag as its record declares${named}`, async function () {
      const { body: browsed } = await agent.get('tags/?limit=1').expectStatus(200);
      const { body } = await agent
        .get(`tags/${browsed.tags[0].id}/${query(include)}`)
        .expectStatus(200);

      tags.responsesFor({ include }).read.parse(body);
    });
  }

  it('returns an added and an edited tag with every field set as its record declares', async function () {
    const { body: added } = await agent
      .post('tags/')
      .body({ tags: [everyField] })
      .expectStatus(201);
    const [{ id }] = added.tags;
    const { body: edited } = await agent
      .put(`tags/${id}/`)
      .body({ tags: [{ description: 'Edited' }] })
      .expectStatus(200);

    tags.responses.add.parse(added);
    tags.responses.edit.parse(edited);
    assert.equal(edited.tags[0].visibility, 'internal');
  });

  it('returns post tags and the primary tag as the tags endpoint returns them', async function () {
    const { body } = await agent.get('posts/?include=tags&limit=all').expectStatus(200);
    const tagged = body.posts.filter((post: { tags: unknown[] }) => post.tags.length);

    assert(tagged.length > 0);
    for (const post of tagged) {
      for (const tag of [...post.tags, post.primary_tag].filter(Boolean)) {
        const { body: read } = await agent.get(`tags/${tag.id}/`).expectStatus(200);
        assert.deepEqual(tag, read.tags[0]);
      }
    }
  });
});
