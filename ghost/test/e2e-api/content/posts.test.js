const assert = require('node:assert/strict');
const cheerio = require('cheerio');
const sinon = require('sinon');
const config = require('../../../core/shared/config');
const moment = require('moment');
const testUtils = require('../../utils');
const models = require('../../../core/server/models');
const postsPublicService = require('../../../core/server/services/posts-public').default;
const api = require('../../../core/server/api/endpoints');
const urlUtilsHelper = require('../../utils/url-utils');

const {
  agentProvider,
  fixtureManager,
  matchers,
  mockManager,
} = require('../../utils/e2e-framework');
const { anyArray, anyContentVersion, anyErrorId, anyEtag, anyUuid, anyISODateTimeWithTZ } =
  matchers;

const postMatcher = {
  published_at: anyISODateTimeWithTZ,
  created_at: anyISODateTimeWithTZ,
  updated_at: anyISODateTimeWithTZ,
  uuid: anyUuid,
};

const postMatcherShallowIncludes = Object.assign({}, postMatcher, {
  tags: anyArray,
  authors: anyArray,
});

async function trackDb(fn) {
  const db = require('../../../core/server/data/db');
  /** @type {import('knex').Knex.Client} */
  const client = db.knex.client;

  const queries = [];
  function handler(/** @type {{sql: string}} */ query) {
    queries.push(query);
  }

  client.on('query', handler);
  try {
    await fn();
  } finally {
    client.off('query', handler);
  }

  return queries;
}

describe('Posts Content API', function () {
  let agent;

  beforeAll(async function () {
    agent = await agentProvider.getContentAPIAgent();
    await fixtureManager.init(
      'owner:post',
      'users',
      'user:inactive',
      'posts',
      'tags:extra',
      'api_keys',
      'newsletters',
      'members:newsletters',
      'feedback',
    );
    await agent.authenticate();

    // Assign a newsletter to one of the posts
    const newsletterId = testUtils.DataGenerator.Content.newsletters[0].id;
    const postId = testUtils.DataGenerator.Content.posts[0].id;
    await models.Post.edit(
      {
        newsletter_id: newsletterId,
        email_recipient_filter: 'status:paid',
        locale: 'fr',
        show_title_and_feature_image: false,
        published_by: fixtureManager.get('users', 1).id,
      },
      { id: postId, context: { internal: true }, importing: true },
    );

    await models.PostsMeta.add(
      {
        post_id: postId,
        email_only: true,
      },
      { context: { internal: true } },
    );

    await models.PostRevision.add(
      {
        post_id: postId,
        lexical: 'private draft revision',
        created_at_ts: Date.now(),
        author_id: fixtureManager.get('users', 1).id,
      },
      { context: { internal: true } },
    );
  });

  it('Can request posts', async function () {
    const res = await agent
      .get('posts/')
      .expectStatus(200)
      .matchHeaderSnapshot({
        'content-version': anyContentVersion,
        etag: anyEtag,
      })
      .matchBodySnapshot({
        posts: new Array(13).fill(postMatcher),
      });

    assert.equal(res.body.posts[0].slug, 'welcome', 'Default order "published_at desc" check');
    assert.equal(res.body.posts[6].slug, 'integrations', 'Default order "published_at desc" check');

    // kitchen sink
    assert.equal(res.body.posts[11].slug, fixtureManager.get('posts', 1).slug);

    const configUrl = new URL(config.get('url'));
    let urlParts = new URL(res.body.posts[11].feature_image);
    assert.equal(urlParts.protocol, configUrl.protocol);
    assert.equal(urlParts.host, configUrl.host);

    urlParts = new URL(res.body.posts[11].url);
    assert.equal(urlParts.protocol, configUrl.protocol);
    assert.equal(urlParts.host, configUrl.host);

    const $ = cheerio.load(res.body.posts[11].html);
    urlParts = new URL($('img').attr('src'));
    assert.equal(urlParts.protocol, configUrl.protocol);
    assert.equal(urlParts.host, configUrl.host);

    const escapedUrl = config.get('url').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    assert.equal(res.body.posts[9].slug, 'not-so-short-bit-complex');
    assert.match(
      res.body.posts[9].html,
      new RegExp(`<a href="${escapedUrl}/about#nowhere" title="Relative URL`),
    );
    assert.equal(res.body.posts[11].slug, 'ghostly-kitchen-sink');
    assert.match(
      res.body.posts[11].html,
      new RegExp(`<img src="${escapedUrl}/content/images/lol.jpg"`),
    );
  });

  it('Cannot request mobiledoc or lexical formats', async function () {
    await agent
      .get(`posts/?formats=mobiledoc,lexical`)
      .expectStatus(200)
      .matchBodySnapshot({
        posts: new Array(13).fill(postMatcher),
      });
  });

  it('Cannot request mobiledoc or lexical fields', async function () {
    await agent
      .get(`posts/?fields=mobiledoc,lexical,published_at,created_at,updated_at,uuid`)
      .expectStatus(200)
      .matchBodySnapshot({
        posts: new Array(13).fill(postMatcher),
      });
  });

  it('Errors upon invalid filter value', async function () {
    await agent
      .get(`posts/?filter=published_at%3A%3C%271715091791890%27`)
      .expectStatus(422)
      .matchBodySnapshot({
        errors: [
          {
            id: anyErrorId,
          },
        ],
      });
  });

  it('Can filter posts by tag', async function () {
    const res = await agent
      .get('posts/?filter=tag:kitchen-sink,featured:true&include=tags')
      .expectStatus(200)
      .matchHeaderSnapshot({
        'content-version': anyContentVersion,
        etag: anyEtag,
      })
      .matchBodySnapshot({
        posts: new Array(4).fill(postMatcher),
      });

    const jsonResponse = res.body;
    const ids = jsonResponse.posts.map((p) => p.id);

    assert.equal(jsonResponse.posts.length, 4);
    assert.deepEqual(
      ids,
      [
        fixtureManager.get('posts', 4).id,
        fixtureManager.get('posts', 2).id,
        fixtureManager.get('posts', 1).id,
        fixtureManager.get('posts', 0).id,
      ],
      'Should have content filtered and ordered',
    );

    jsonResponse.posts.forEach((post) => {
      if (post.featured) {
        assert.equal(
          post.featured,
          true,
          `Each post must either be featured or have the tag 'kitchen-sink'`,
        );
      } else {
        const tag = post.tags
          .map((t) => t.slug)
          .filter((s) => s === 'kitchen-sink')
          .pop();
        assert.equal(
          tag,
          'kitchen-sink',
          `Each post must either be featured or have the tag 'kitchen-sink'`,
        );
      }
    });
  });

  it('Can filter posts by authors', async function () {
    const res = await agent
      .get('posts/?filter=authors:[joe-bloggs,pat,ghost,slimer-mcectoplasm]&include=authors')
      .expectStatus(200)
      .matchHeaderSnapshot({
        'content-version': anyContentVersion,
        etag: anyEtag,
      })
      .matchBodySnapshot({
        posts: new Array(13).fill(postMatcher),
      });

    const jsonResponse = res.body;

    assert.equal(
      jsonResponse.posts[0].slug,
      'welcome',
      'The API orders by number of matched authors, then by published_at desc, then by id desc',
    );

    const primaryAuthors = jsonResponse.posts.map((post) => {
      return post.primary_author.slug;
    });
    const ghostPrimaryAuthors = primaryAuthors.filter((value) => {
      return value === 'ghost';
    });
    const joePrimaryAuthors = primaryAuthors.filter((value) => {
      return value === 'joe-bloggs';
    });

    assert.equal(
      ghostPrimaryAuthors.length,
      7,
      `Each post must either have the author 'joe-bloggs' or 'ghost', 'pat' is non existing author`,
    );
    assert.equal(
      joePrimaryAuthors.length,
      6,
      `Each post must either have the author 'joe-bloggs' or 'ghost', 'pat' is non existing author`,
    );
  });

  it('Ignores filters on staff and post data that is not exposed', async function () {
    for (const filter of [
      "authors.email:~'example'",
      "authors.last_seen:>'2000-01-01'",
      'primary_author.status:active',
      'authors.roles.name:Owner',
      'authors.roles_users.role_id:role-id',
      'email_only:true',
      'locale:fr',
      `newsletter_id:${testUtils.DataGenerator.Content.newsletters[0].id}`,
      'show_title_and_feature_image:false',
      `published_by:${fixtureManager.get('users', 1).id}`,
      `post_revisions.author_id:${fixtureManager.get('users', 1).id}`,
      "post_revisions.lexical:~'private draft'",
    ]) {
      await agent
        .get(`posts/?limit=all&filter=${encodeURIComponent(filter)}`)
        .expectStatus(200)
        .expect(({ body }) => {
          assert.equal(body.posts.length, 13, `filter "${filter}" should be ignored`);
        });
    }
  });

  it('Ignores filters on staff data that is not exposed inside a negated group', async function () {
    // Every author's email has an @, so each filter would match no post if it were applied
    for (const filter of ["-(authors.email:~'@')", "-(primary_author.email:~'@')"]) {
      await agent
        .get(`posts/?limit=all&filter=${encodeURIComponent(filter)}`)
        .expectStatus(200)
        .expect(({ body }) => {
          assert.equal(body.posts.length, 13, `filter "${filter}" should be ignored`);
        });
    }
  });

  it('Ignores ordering by fields that are not exposed', async function () {
    const { body: defaultBody } = await agent.get('posts/?limit=all').expectStatus(200);
    const defaultIds = defaultBody.posts.map((post) => post.id);

    for (const order of [
      'email_only asc',
      'email_recipient_filter asc',
      'recipient_filter asc',
      'filter asc',
      'locale asc',
      'newsletter_id asc',
      'published_by asc',
      'by asc',
      'show_title_and_feature_image desc',
    ]) {
      await agent
        .get(`posts/?limit=all&order=${encodeURIComponent(order)}`)
        .expectStatus(200)
        .expect(({ body }) => {
          assert.deepEqual(
            body.posts.map((post) => post.id),
            defaultIds,
            `order "${order}" should be ignored`,
          );
        });
    }
  });

  it('Can filter posts by visibility', async function () {
    await agent
      .get('posts/?limit=all&filter=visibility:paid')
      .expectStatus(200)
      .expect(({ body }) => {
        assert.equal(body.posts.length, 1);
        assert.equal(body.posts[0].visibility, 'paid');
      });
  });

  it('Ignores hidden selectors in post read request bodies', async function () {
    const post = fixtureManager.get('posts', 0);

    for (const identifier of [{ id: post.id }, { slug: post.slug }, { uuid: post.uuid }]) {
      for (const selectors of [
        { locale: 'not-the-stored-locale' },
        { newsletter_id: '000000000000000000000000' },
        { email_recipient_filter: 'not-the-stored-filter' },
        { published_by: '000000000000000000000000' },
        { html: 'not-the-stored-body' },
        { lexical: 'not-the-stored-body' },
        { mobiledoc: 'not-the-stored-body' },
        { plaintext: 'not-the-stored-body' },
      ]) {
        // A prior successful response must not hide an unsafe lookup behind the cache.
        await postsPublicService.service.cache?.reset();
        const { body } = await agent
          .get(`posts/${post.id}/?fields=id,slug,uuid`, { body: { ...identifier, ...selectors } })
          .expectStatus(200);

        assert.deepEqual(body.posts, [{ id: post.id, slug: post.slug, uuid: post.uuid }]);
      }
    }
  });

  it('Rejects post read bodies without a public identifier', async function () {
    const post = fixtureManager.get('posts', 0);

    for (const body of [
      { locale: 'fr' },
      { newsletter_id: fixtureManager.get('newsletters', 0).id },
    ]) {
      await postsPublicService.service.cache?.reset();
      await agent.get(`posts/${post.id}/`, { body }).expectStatus(400);
    }
  });

  it('Can request fields of posts', async function () {
    await agent
      .get('posts/?&fields=url')
      .expectStatus(200)
      .matchHeaderSnapshot({
        'content-version': anyContentVersion,
        etag: anyEtag,
      })
      .matchBodySnapshot();
  });

  it('Can request the url of a single post with a narrowed fields list', async function () {
    // `findOne` drops the primary key when `?fields` omits it, and the URL
    // is looked up by id — so without the serializer forcing it back in,
    // the post serializes /404/ instead of its own URL.
    const { body } = await agent.get('posts/slug/welcome/?fields=title,url').expectStatus(200);

    assert.doesNotMatch(body.posts[0].url, /\/404\//);
    assert.deepEqual(Object.keys(body.posts[0]).sort(), ['slug', 'title', 'url']);
  });

  it('Can include relations', async function () {
    await agent
      .get('posts/?include=tags,authors')
      .expectStatus(200)
      .matchHeaderSnapshot({
        'content-version': anyContentVersion,
        etag: anyEtag,
      })
      .matchBodySnapshot({
        posts: new Array(13).fill(postMatcherShallowIncludes),
      });
  });

  it('Can include sentiment', async function () {
    // The feedback fixture gives this post a single positive score
    const post = fixtureManager.get('posts', 1);

    const readRes = await agent.get(`posts/${post.id}/?include=sentiment`).expectStatus(200);
    assert.equal(readRes.body.posts[0].sentiment, 100);

    const slugRes = await agent.get(`posts/slug/${post.slug}/?include=sentiment`).expectStatus(200);
    assert.equal(slugRes.body.posts[0].sentiment, 100);

    const browseRes = await agent.get('posts/?include=sentiment').expectStatus(200);
    assert.equal(browseRes.body.posts.find(({ id }) => id === post.id).sentiment, 100);
  });

  it('Can request posts from different origin', async function () {
    await agent
      .get('posts/')
      .header('Origin', 'https://example.com')
      .expectStatus(200)
      .matchHeaderSnapshot({
        'content-version': anyContentVersion,
        etag: anyEtag,
      })
      .matchBodySnapshot({
        posts: new Array(13).fill(postMatcher),
      });
  });

  it('Can filter by published date', async function () {
    function createFilter(publishedAt, op) {
      // This line deliberately uses double quotes because GQL cannot handle either double quotes
      // or escaped singles, see TryGhost/GQL#34
      return encodeURIComponent('published_at:' + op + "'" + publishedAt + "'");
    }

    const res = await agent
      .get('posts/?limit=1')
      .expectStatus(200)
      .matchHeaderSnapshot({
        'content-version': anyContentVersion,
        etag: anyEtag,
      })
      .matchBodySnapshot({
        posts: new Array(1).fill(postMatcher),
      });

    const post = res.body.posts[0];
    const publishedAt = moment(post.published_at).format('YYYY-MM-DD HH:mm:ss');

    const res2 = await agent
      .get(`posts/?limit=1&filter=${createFilter(publishedAt, `<`)}`)
      .expectStatus(200)
      .matchHeaderSnapshot({
        'content-version': anyContentVersion,
        etag: anyEtag,
      })
      .matchBodySnapshot({
        posts: new Array(1).fill(postMatcher),
      });

    const post2 = res2.body.posts[0];
    const publishedAt2 = moment(post2.published_at).format('YYYY-MM-DD HH:mm:ss');

    assert.equal(post2.title, 'Customizing your brand and design settings');

    const res3 = await agent
      .get(`posts/?limit=1&filter=${createFilter(publishedAt2, `>`)}`)
      .expectStatus(200)
      .matchHeaderSnapshot({
        'content-version': anyContentVersion,
        etag: anyEtag,
      })
      .matchBodySnapshot({
        posts: new Array(1).fill(postMatcher),
      });

    const post3 = res3.body.posts[0];
    assert.equal(post3.title, 'Start here for a quick overview of everything you need to know');
  });

  it('Can request a single post', async function () {
    await agent
      .get(`posts/${fixtureManager.get('posts', 0).id}/`)
      .expectStatus(200)
      .matchHeaderSnapshot({
        'content-version': anyContentVersion,
        etag: anyEtag,
      })
      .matchBodySnapshot({
        posts: new Array(1).fill(postMatcher),
      });
  });

  it('Can include free and paid tiers for public post', async function () {
    const publicPost = testUtils.DataGenerator.forKnex.createPost({
      slug: 'free-to-see',
      visibility: 'public',
      published_at: moment().add(15, 'seconds').toDate(), // here to ensure sorting is not modified
    });
    await models.Post.add(publicPost, { context: { internal: true } });

    const publicPostRes = await agent
      .get(`posts/${publicPost.id}/?include=tiers`)
      .expectStatus(200);
    const publicPostData = publicPostRes.body.posts[0];
    assert.equal(publicPostData.tiers.length, 2);
  });

  it('Can include free and paid tiers for members only post', async function () {
    const membersPost = testUtils.DataGenerator.forKnex.createPost({
      slug: 'thou-shalt-not-be-seen',
      visibility: 'members',
      published_at: moment().add(45, 'seconds').toDate(), // here to ensure sorting is not modified
    });
    await models.Post.add(membersPost, { context: { internal: true } });

    const membersPostRes = await agent
      .get(`posts/${membersPost.id}/?include=tiers`)
      .expectStatus(200);
    const membersPostData = membersPostRes.body.posts[0];
    assert.equal(membersPostData.tiers.length, 2);
  });

  it('Can include only paid tier for paid post', async function () {
    const paidPost = testUtils.DataGenerator.forKnex.createPost({
      slug: 'thou-shalt-be-paid-for',
      visibility: 'paid',
      published_at: moment().add(30, 'seconds').toDate(), // here to ensure sorting is not modified
    });
    await models.Post.add(paidPost, { context: { internal: true } });

    const paidPostRes = await agent.get(`posts/${paidPost.id}/?include=tiers`).expectStatus(200);
    const paidPostData = paidPostRes.body.posts[0];
    assert.equal(paidPostData.tiers.length, 1);
  });

  it('Hides paid text when requesting html and plaintext with a leading paywall', async function () {
    const secret = 'Secret body behind the leading paywall';
    const lexical = JSON.parse(testUtils.DataGenerator.markdownToLexical(secret));
    lexical.root.children.unshift({ type: 'paywall', version: 1 });

    const post = await models.Post.add(
      {
        title: 'Leading paywall',
        slug: 'content-api-leading-paywall',
        status: 'published',
        visibility: 'paid',
        custom_excerpt: null,
        lexical: JSON.stringify(lexical),
      },
      { context: { internal: true } },
    );

    try {
      assert.ok(post.get('html').startsWith('<!--members-only-->'));
      assert.match(post.get('plaintext'), /Secret body behind the leading paywall/);

      const { body } = await agent
        .get(`posts/slug/${post.get('slug')}/?formats=html,plaintext`)
        .expectStatus(200);

      assert.equal(body.posts.length, 1);
      assert.equal(body.posts[0].access, false);
      assert.equal(body.posts[0].html, '');
      assert.equal(body.posts[0].plaintext, '');
      assert.equal(body.posts[0].excerpt, '');
    } finally {
      await models.Post.destroy({ id: post.id }, { context: { internal: true } });
    }
  });

  describe('gated blocks in public posts', function () {
    const secret = 'Paid-member gated block secret';
    let post;

    beforeAll(async function () {
      post = await models.Post.add(
        {
          title: 'Public post with a paid gated block',
          slug: 'content-api-public-gated-block',
          status: 'published',
          visibility: 'public',
          custom_excerpt: null,
          lexical: testUtils.DataGenerator.markdownToLexical(
            'Public lead content\n\n' +
              `<!--kg-gated-block:begin nonMember:false memberSegment:"status:-free" -->\n\n${secret}\n\n<!--kg-gated-block:end-->`,
          ),
        },
        { context: { internal: true } },
      );

      assert.match(post.get('html'), /kg-gated-block:begin/);
      assert.match(post.get('plaintext'), new RegExp(secret));
    });

    afterAll(async function () {
      await models.Post.destroy({ id: post.id }, { context: { internal: true } });
    });

    const cases = [
      ['formats=plaintext', ['plaintext', 'excerpt']],
      ['formats=html,plaintext', ['html', 'plaintext', 'excerpt']],
      ['fields=plaintext', ['plaintext']],
      ['fields=excerpt', ['excerpt']],
      ['fields=title,plaintext,excerpt', ['plaintext', 'excerpt']],
    ];

    for (const [query, expectedFields] of cases) {
      it(`Strips paid gated block text from a read with ?${query}`, async function () {
        const { body } = await agent
          .get(`posts/slug/${post.get('slug')}/?${query}`)
          .expectStatus(200);

        const [result] = body.posts;
        for (const field of expectedFields) {
          assert.equal(typeof result[field], 'string', `${field} should be returned`);
          assert.match(result[field], /Public lead content/, `${field} should keep public text`);
          assert.doesNotMatch(result[field], new RegExp(secret), `${field} leaked gated text`);
        }
      });

      it(`Strips paid gated block text from a browse with ?${query}`, async function () {
        const { body } = await agent
          .get(`posts/?filter=slug:${post.get('slug')}&${query}`)
          .expectStatus(200);

        const [result] = body.posts;
        for (const field of expectedFields) {
          assert.equal(typeof result[field], 'string', `${field} should be returned`);
          assert.doesNotMatch(result[field], new RegExp(secret), `${field} leaked gated text`);
        }
      });
    }

    it('Does not return html that was only fetched for gating', async function () {
      const { body: fieldsBody } = await agent
        .get(`posts/slug/${post.get('slug')}/?fields=title,plaintext`)
        .expectStatus(200);
      assert.equal(Object.hasOwn(fieldsBody.posts[0], 'html'), false);
      assert.equal(typeof fieldsBody.posts[0].plaintext, 'string');

      const { body: formatsBody } = await agent
        .get(`posts/slug/${post.get('slug')}/?formats=plaintext`)
        .expectStatus(200);
      assert.equal(formatsBody.posts[0].html, undefined);
    });
  });

  it('ignores Payment Authorization on gated Content API reads', async function () {
    const paidPost = testUtils.DataGenerator.forKnex.createPost({
      slug: 'mp-content-api-paid',
      visibility: 'paid',
      lexical: testUtils.DataGenerator.markdownToLexical('Secret paid body'),
      published_at: moment().add(35, 'seconds').toDate(),
    });
    const created = await models.Post.add(paidPost, { context: { internal: true } });

    try {
      const { body } = await agent
        .get(`posts/slug/mp-content-api-paid/?formats=html`)
        .header('Authorization', 'Payment test-credential')
        .expectStatus(200);

      assert.doesNotMatch(body.posts[0].html || '', /Secret paid body/);
    } finally {
      await models.Post.destroy({ id: created.id }, { context: { internal: true } });
    }
  });

  it('Does not allow gated content fields as filter oracles', async function () {
    const secret = 'Secret paid filter oracle body';
    const paidPost = testUtils.DataGenerator.forKnex.createPost({
      slug: 'content-api-filter-oracle',
      visibility: 'paid',
      lexical: testUtils.DataGenerator.markdownToLexical(secret),
      mobiledoc: JSON.stringify({
        version: '0.3.1',
        atoms: [],
        cards: [],
        markups: [],
        sections: [[1, 'p', [[0, [], 0, secret]]]],
      }),
      html: `<p>${secret}</p>`,
      plaintext: secret,
      published_at: moment().add(35, 'seconds').toDate(),
    });
    const created = await models.Post.add(paidPost, { context: { internal: true } });

    try {
      const { body: defaultBody } = await agent.get('posts/?limit=all').expectStatus(200);
      const defaultIds = defaultBody.posts.map((post) => post.id);

      for (const field of ['html', 'plaintext', 'lexical', 'mobiledoc']) {
        await agent
          .get(`posts/?limit=all&filter=${encodeURIComponent(`${field}:~'${secret}'`)}`)
          .expectStatus(200)
          .expect(({ body }) => {
            assert.deepEqual(
              body.posts.map((post) => post.id),
              defaultIds,
              `filter on "${field}" should be ignored`,
            );
          });
      }
    } finally {
      await models.Post.destroy({ id: created.id }, { context: { internal: true } });
    }
  });

  it('Can include specific tier for post with tiers visibility', async function () {
    const res = await agent.get(`tiers/`).expectStatus(200);

    const jsonResponse = res.body;
    const paidTier = jsonResponse.tiers.find((p) => p.type === 'paid');

    const tiersPost = testUtils.DataGenerator.forKnex.createPost({
      slug: 'thou-shalt-be-for-specific-tiers',
      visibility: 'tiers',
      published_at: moment().add(30, 'seconds').toDate(), // here to ensure sorting is not modified
    });

    tiersPost.tiers = [paidTier];

    await models.Post.add(tiersPost, { context: { internal: true } });

    const tiersPostRes = await agent.get(`posts/${tiersPost.id}/?include=tiers`).expectStatus(200);

    const tiersPostData = tiersPostRes.body.posts[0];

    assert.equal(tiersPostData.tiers.length, 1);
  });

  it('Can use post excerpt as field', async function () {
    await agent.get(`posts/?fields=excerpt`).expectStatus(200).matchBodySnapshot();
  });

  it('Can use post plaintext as field', async function () {
    await agent.get(`posts/?fields=plaintext`).expectStatus(200).matchBodySnapshot();
  });

  it('Adds ?ref tags', async function () {
    const post = await models.Post.add(
      {
        title: 'title',
        status: 'published',
        slug: 'add-ref-tags',
        mobiledoc: JSON.stringify({
          version: '0.3.1',
          atoms: [],
          cards: [
            ['html', { html: '<a href="https://example.com">Link</a><a href="invalid">Test</a>' }],
          ],
          markups: [],
          sections: [
            [10, 0],
            [1, 'p', []],
          ],
          ghostVersion: '4.0',
        }),
      },
      { context: { internal: true } },
    );

    let response = await agent.get(`posts/${post.id}/`).expectStatus(200);
    assert(
      response.body.posts[0].html.includes(
        '<a href="https://example.com/?ref=127.0.0.1">Link</a><a href="invalid">Test</a>',
      ),
      'Html not expected (should contain ?ref): ' + response.body.posts[0].html,
    );

    // Disable outbound link tracking
    mockManager.mockSetting('outbound_link_tagging', false);
    response = await agent.get(`posts/${post.id}/`).expectStatus(200);
    assert(
      response.body.posts[0].html.includes(
        '<a href="https://example.com">Link</a><a href="invalid">Test</a>',
      ),
      'Html not expected: ' + response.body.posts[0].html,
    );
  });

  it('Does not select * by default', async function () {
    let queries = await trackDb(() => agent.get('posts/?limit=all').expectStatus(200));
    let postsRelatedQueries = queries.filter((q) => q.sql.includes('`posts`'));
    for (const query of postsRelatedQueries) {
      const sqlWithoutCount = query.sql.replace(/count\(\*\)/g, '');
      assert(!sqlWithoutCount.includes('*'), 'Query should not select *');
    }

    queries = await trackDb(() => agent.get('posts/?limit=3').expectStatus(200));
    postsRelatedQueries = queries.filter((q) => q.sql.includes('`posts`'));
    for (const query of postsRelatedQueries) {
      const sqlWithoutCount = query.sql.replace(/count\(\*\)/g, '');
      assert(!sqlWithoutCount.includes('*'), 'Query should not select *');
    }

    queries = await trackDb(() => agent.get('posts/?include=tags,authors').expectStatus(200));
    postsRelatedQueries = queries.filter((q) => q.sql.includes('`posts`'));
    for (const query of postsRelatedQueries) {
      const sqlWithoutCount = query.sql.replace(/count\(\*\)/g, '');
      assert(!sqlWithoutCount.includes('*'), 'Query should not select *');
    }
  });

  it('Can skip pagination counts when skipPagination is true', async function () {
    const queries = await trackDb(() => {
      return api.postsPublic.browse({
        filter: "published_at:>'2015-07-20'",
        skipPagination: true,
        limit: 1,
        order: 'published_at asc',
        context: {},
      });
    });

    const postsCountQueries = queries.filter((query) => {
      return query.sql.includes('count(') && query.sql.includes('`posts`');
    });

    assert.equal(postsCountQueries.length, 0);
  });

  it('Strips out gated blocks not viewable by anonymous viewers ', async function () {
    const post = await models.Post.add(
      {
        title: 'title',
        status: 'published',
        slug: 'gated-blocks',
        lexical: JSON.stringify({
          root: {
            children: [
              {
                type: 'html',
                version: 1,
                html: '<p>Visible to free/paid members</p>',
                visibility: {
                  web: { nonMember: false, memberSegment: 'status:free,status:-free' },
                  email: { memberSegment: '' },
                },
              },
              {
                type: 'html',
                version: 1,
                html: '<p>Visible to anonymous viewers</p>',
                visibility: {
                  web: { nonMember: true, memberSegment: '' },
                  email: { memberSegment: '' },
                },
              },
              {
                children: [],
                direction: null,
                format: '',
                indent: 0,
                type: 'paragraph',
                version: 1,
              },
            ],
            direction: null,
            format: '',
            indent: 0,
            type: 'root',
            version: 1,
          },
        }),
      },
      { context: { internal: true } },
    );

    const response = await agent.get(`posts/${post.id}/`).expectStatus(200);

    assert.doesNotMatch(response.body.posts[0].html, /Visible to free\/paid members/);
    assert.match(response.body.posts[0].html, /Visible to anonymous viewers/);
  });

  it('has consistent ordering of posts across pages with the same published_at timestamp', async function () {
    const publishedAt = moment().toDate().toISOString();

    const post1 = await models.Post.add(
      {
        title: 'title',
        status: 'published',
        published_at: publishedAt,
        slug: 'consistent-ordering-1',
        tags: [{ slug: 'consistent-order-test' }],
        lexical: testUtils.DataGenerator.markdownToLexical('post 1'),
      },
      { context: { internal: true } },
    );

    const post2 = await models.Post.add(
      {
        title: 'title',
        status: 'published',
        published_at: publishedAt,
        slug: 'consistent-ordering-2',
        tags: [{ slug: 'consistent-order-test' }],
        lexical: testUtils.DataGenerator.markdownToLexical('post 2'),
      },
      { context: { internal: true } },
    );

    const page1Response = await agent
      .get('posts/?filter=tags:consistent-order-test&page=1&limit=1')
      .expectStatus(200);

    const page2Response = await agent
      .get('posts/?filter=tags:consistent-order-test&page=2&limit=1')
      .expectStatus(200);

    // published_at desc, id desc. First page should have post 2, second page should have post 1.
    assert.equal(page1Response.body.posts[0].id, post2.id, 'First page should have post 2');
    assert.equal(page2Response.body.posts[0].id, post1.id, 'Second post should have post 1');
  });

  describe('URL transformations', function () {
    const siteUrl = config.get('url');
    const cdnUrl = 'https://cdn.example.com';

    afterEach(function () {
      sinon.restore();
    });

    it('Can read Mobiledoc post with all URLs as absolute site URLs', async function () {
      const res = await agent
        .get('posts/?filter=slug:post-with-all-media-types-mobiledoc')
        .expectStatus(200);

      const post = res.body.posts[0];

      assert.equal(post.feature_image, `${siteUrl}/content/images/feature.jpg`);
      assert(post.html.includes(`${siteUrl}/content/images/inline.jpg`));
      assert(post.html.includes(`${siteUrl}/content/files/document.pdf`));
      assert(post.html.includes(`${siteUrl}/content/media/video.mp4`));
      assert(post.html.includes(`${siteUrl}/content/media/audio.mp3`));
      assert(post.html.includes(`${siteUrl}/content/images/snippet-inline.jpg`));
      assert(post.html.includes(`${siteUrl}/content/files/snippet-document.pdf`));
      assert(post.html.includes(`${siteUrl}/content/media/snippet-video.mp4`));
      assert(post.html.includes(`${siteUrl}/content/media/snippet-audio.mp3`));
      assert(!post.html.includes('__GHOST_URL__'));
    });

    it('Can read Lexical post with all URLs as absolute site URLs', async function () {
      const res = await agent
        .get('posts/?filter=slug:post-with-all-media-types-lexical')
        .expectStatus(200);

      const post = res.body.posts[0];

      assert.equal(post.feature_image, `${siteUrl}/content/images/feature.jpg`);
      assert(post.html.includes(`${siteUrl}/content/images/inline.jpg`));
      assert(post.html.includes(`${siteUrl}/content/files/document.pdf`));
      assert(post.html.includes(`${siteUrl}/content/media/video.mp4`));
      assert(post.html.includes(`${siteUrl}/content/media/audio.mp3`));
      assert(post.html.includes(`${siteUrl}/content/images/snippet-inline.jpg`));
      assert(post.html.includes(`${siteUrl}/content/files/snippet-document.pdf`));
      assert(post.html.includes(`${siteUrl}/content/media/snippet-video.mp4`));
      assert(post.html.includes(`${siteUrl}/content/media/snippet-audio.mp3`));
      assert(!post.html.includes('__GHOST_URL__'));
    });

    it('Can read Mobiledoc post with CDN URLs when configured', async function () {
      urlUtilsHelper.stubUrlUtilsWithCdn(
        {
          assetBaseUrls: { image: cdnUrl, media: cdnUrl, files: cdnUrl },
        },
        sinon,
      );

      const res = await agent
        .get('posts/?filter=slug:post-with-all-media-types-mobiledoc')
        .expectStatus(200);

      const post = res.body.posts[0];

      // All assets use CDN URL
      assert.equal(post.feature_image, `${cdnUrl}/content/images/feature.jpg`);
      assert(post.html.includes(`${cdnUrl}/content/images/inline.jpg`));
      assert(post.html.includes(`${cdnUrl}/content/files/document.pdf`));
      assert(post.html.includes(`${cdnUrl}/content/media/video.mp4`));
      assert(post.html.includes(`${cdnUrl}/content/media/audio.mp3`));
      // Video/audio thumbnails use CDN URL
      assert(post.html.includes(`${cdnUrl}/content/images/video-thumb.jpg`));
      // Gallery images use CDN URL
      assert(post.html.includes(`${cdnUrl}/content/images/gallery-1.jpg`));
      assert(post.html.includes(`${cdnUrl}/content/images/gallery-2.jpg`));
      // Inserted snippet use CDN URL
      assert(post.html.includes(`${cdnUrl}/content/images/snippet-inline.jpg`));
      assert(post.html.includes(`${cdnUrl}/content/files/snippet-document.pdf`));
      assert(post.html.includes(`${cdnUrl}/content/media/snippet-video.mp4`));
      assert(post.html.includes(`${cdnUrl}/content/media/snippet-audio.mp3`));
      assert(!post.html.includes('__GHOST_URL__'));
    });

    it('Can read Lexical post with CDN URLs when configured', async function () {
      urlUtilsHelper.stubUrlUtilsWithCdn(
        {
          assetBaseUrls: { media: cdnUrl, files: cdnUrl, image: cdnUrl },
        },
        sinon,
      );

      const res = await agent
        .get('posts/?filter=slug:post-with-all-media-types-lexical')
        .expectStatus(200);

      const post = res.body.posts[0];

      // Images use CDN URL
      assert.equal(post.feature_image, `${cdnUrl}/content/images/feature.jpg`);
      assert(post.html.includes(`${cdnUrl}/content/images/inline.jpg`));
      // Video/audio thumbnails use CDN URL
      assert(post.html.includes(`${cdnUrl}/content/images/video-thumb.jpg`));
      assert(post.html.includes(`${cdnUrl}/content/images/audio-thumb.jpg`));
      // Gallery images use CDN URL
      assert(post.html.includes(`${cdnUrl}/content/images/gallery-1.jpg`));
      assert(post.html.includes(`${cdnUrl}/content/images/gallery-2.jpg`));
      // Media/files use CDN URL
      assert(post.html.includes(`${cdnUrl}/content/files/document.pdf`));
      assert(post.html.includes(`${cdnUrl}/content/media/video.mp4`));
      assert(post.html.includes(`${cdnUrl}/content/media/audio.mp3`));
      // Inserted snippet images use CDN URL
      assert(post.html.includes(`${cdnUrl}/content/images/snippet-inline.jpg`));
      // Inserted snippet media/files use CDN URL
      assert(post.html.includes(`${cdnUrl}/content/files/snippet-document.pdf`));
      assert(post.html.includes(`${cdnUrl}/content/media/snippet-video.mp4`));
      assert(post.html.includes(`${cdnUrl}/content/media/snippet-audio.mp3`));
      assert(!post.html.includes('__GHOST_URL__'));
    });
  });
});
