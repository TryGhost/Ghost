const {
  agentProvider,
  fixtureManager,
  matchers,
  mockManager,
} = require('../../utils/e2e-framework');
const { anyEtag, anyErrorId, anyContentVersion, anyString } = matchers;
const assert = require('node:assert/strict');
const { assertMatchSnapshot } = require('../../utils/assertions');
const config = require('../../../core/shared/config');
const sinon = require('sinon');
const escapeRegExp = require('lodash/escapeRegExp');
const settingsHelpers = require('../../../core/server/services/settings-helpers');
const urlUtilsHelper = require('../../utils/url-utils');

// @TODO: factor out these requires
const ObjectId = require('bson-objectid').default;
const testUtils = require('../../utils');
const models = require('../../../core/server/models/index');
const logging = require('@tryghost/logging');

function testCleanedSnapshot(html, cleaned) {
  for (const [key, value] of Object.entries(cleaned)) {
    html = html.replace(new RegExp(escapeRegExp(key), 'g'), value);
  }
  assertMatchSnapshot({ html });
}

const matchEmailPreviewBody = {
  email_previews: [
    {
      html: anyString,
      plaintext: anyString,
    },
  ],
};

describe('Email Preview API', function () {
  let agent;

  afterEach(function () {
    mockManager.restore();
    sinon.restore();
  });

  beforeEach(function () {
    mockManager.mockMailgun();
    sinon.stub(settingsHelpers, 'getMembersValidationKey').returns('test-validation-key');
    // Stub Date.getFullYear to return a fixed year for consistent snapshots
    sinon.stub(Date.prototype, 'getFullYear').returns(2025);
  });

  beforeAll(async function () {
    agent = await agentProvider.getAdminAPIAgent();
    await fixtureManager.init('users', 'newsletters', 'posts');
    await agent.loginAsOwner();
  });

  describe('Read', function () {
    it("can't retrieve for non existent post", async function () {
      await agent
        .get('email_previews/posts/abcd1234abcd1234abcd1234/')
        .expectStatus(404)
        .matchHeaderSnapshot({
          'content-version': anyContentVersion,
          etag: anyEtag,
        })
        .matchBodySnapshot({
          errors: [
            {
              id: anyErrorId,
            },
          ],
        });
    });

    it('can read post email preview with fields', async function () {
      const defaultNewsletter = await models.Newsletter.getDefaultNewsletter();
      await agent
        .get(`email_previews/posts/${fixtureManager.get('posts', 0).id}/`)
        .expectStatus(200)
        .matchHeaderSnapshot({
          'content-version': anyContentVersion,
          etag: anyEtag,
        })
        .matchBodySnapshot(matchEmailPreviewBody)
        .expect(({ body }) => {
          testCleanedSnapshot(body.email_previews[0].html, {
            [defaultNewsletter.get('uuid')]: 'requested-newsletter-uuid',
          });
          testCleanedSnapshot(body.email_previews[0].plaintext, {
            [defaultNewsletter.get('uuid')]: 'requested-newsletter-uuid',
          });
        });
    });

    it('can read post email preview with email card and replacements', async function () {
      const defaultNewsletter = await models.Newsletter.getDefaultNewsletter();
      const post = testUtils.DataGenerator.forKnex.createPost({
        id: ObjectId().toHexString(),
        title: 'Post with email-only card',
        slug: 'email-only-card',
        mobiledoc:
          '{"version":"0.3.1","atoms":[],"cards":[["email",{"html":"<p>Hey {first_name \\"there\\"} {unknown}</p><p><strong>Welcome to your first Ghost email!</strong></p>"}],["email",{"html":"<p>Another email card with a similar replacement, {first_name, \\"see?\\"}</p>"}]],"markups":[],"sections":[[10,0],[1,"p",[[0,[],0,"This is the actual post content..."]]],[10,1],[1,"p",[]]]}',
        html: '<p>This is the actual post content...</p>',
        plaintext: 'This is the actual post content...',
        status: 'draft',
        uuid: 'd52c42ae-2755-455c-80ec-70b2ec55c904',
        published_at: new Date(0),
      });

      await models.Post.add(post, { context: { internal: true } });

      await agent
        .get(`email_previews/posts/${post.id}/`)
        .expectStatus(200)
        .matchHeaderSnapshot({
          'content-version': anyContentVersion,
          etag: anyEtag,
        })
        .matchBodySnapshot(matchEmailPreviewBody)
        .expect(({ body }) => {
          testCleanedSnapshot(body.email_previews[0].html, {
            [defaultNewsletter.get('uuid')]: 'requested-newsletter-uuid',
          });
          testCleanedSnapshot(body.email_previews[0].plaintext, {
            [defaultNewsletter.get('uuid')]: 'requested-newsletter-uuid',
          });
        });
    });

    it('has custom content transformations for email compatibility', async function () {
      const defaultNewsletter = await models.Newsletter.getDefaultNewsletter();
      const post = testUtils.DataGenerator.forKnex.createPost({
        id: ObjectId().toHexString(),
        title: 'Post with email-only card',
        slug: 'email-only-card',
        mobiledoc:
          '{"version":"0.3.1","atoms":[],"cards":[],"markups":[["a",["href","https://ghost.org"]]],"sections":[[1,"p",[[0,[],0,"Testing "],[0,[0],1,"links"],[0,[],0," in email excerpt and apostrophes \'"]]]]}',
        html: '<p>This is the actual post content...</p>',
        plaintext: 'This is the actual post content...',
        status: 'draft',
        uuid: 'd52c42ae-2755-455c-80ec-70b2ec55c904',
        published_at: new Date(0),
      });

      await models.Post.add(post, { context: { internal: true } });

      await agent
        .get(`email_previews/posts/${post.id}/`)
        .expectStatus(200)
        .matchHeaderSnapshot({
          'content-version': anyContentVersion,
          etag: anyEtag,
        })
        .matchBodySnapshot(matchEmailPreviewBody)
        .expect(({ body }) => {
          // Extra assert to ensure apostrophe is transformed
          assert.doesNotMatch(
            body.email_previews[0].html,
            /Testing links in email excerpt and apostrophes &apos;/,
          );
          assert.match(
            body.email_previews[0].html,
            /Testing links in email excerpt and apostrophes &#39;/,
          );

          testCleanedSnapshot(body.email_previews[0].html, {
            [defaultNewsletter.get('uuid')]: 'requested-newsletter-uuid',
          });
          testCleanedSnapshot(body.email_previews[0].plaintext, {
            [defaultNewsletter.get('uuid')]: 'requested-newsletter-uuid',
          });
        });
    });

    it('uses the posts newsletter by default', async function () {
      const defaultNewsletter = await models.Newsletter.getDefaultNewsletter();
      const selectedNewsletter = fixtureManager.get('newsletters', 0);
      assert.notEqual(
        defaultNewsletter.id,
        selectedNewsletter.id,
        'Should use a non-default newsletter for this test',
      );

      const post = testUtils.DataGenerator.forKnex.createPost({
        id: ObjectId().toHexString(),
        title: 'Post with email-only card',
        slug: 'email-only-card',
        mobiledoc:
          '{"version":"0.3.1","atoms":[],"cards":[],"markups":[["a",["href","https://ghost.org"]]],"sections":[[1,"p",[[0,[],0,"Testing "],[0,[0],1,"links"],[0,[],0," in email excerpt and apostrophes \'"]]]]}',
        html: '<p>This is the actual post content...</p>',
        plaintext: 'This is the actual post content...',
        status: 'scheduled',
        uuid: 'd52c42ae-2755-455c-80ec-70b2ec55c904',
        newsletter_id: selectedNewsletter.id,
        published_at: new Date(0),
      });

      await models.Post.add(post, { context: { internal: true } });

      await agent
        .get(`email_previews/posts/${post.id}/`)
        .expectStatus(200)
        .matchHeaderSnapshot({
          'content-version': anyContentVersion,
          etag: anyEtag,
        })
        .matchBodySnapshot(matchEmailPreviewBody)
        .expect(({ body }) => {
          // Extra assert to ensure newsletter is correct
          assert.doesNotMatch(
            body.email_previews[0].html,
            new RegExp(defaultNewsletter.get('name')),
          );
          assert.match(body.email_previews[0].html, new RegExp(selectedNewsletter.name));
          testCleanedSnapshot(body.email_previews[0].html, {
            [selectedNewsletter.uuid]: 'requested-newsletter-uuid',
          });
          testCleanedSnapshot(body.email_previews[0].plaintext, {
            [selectedNewsletter.uuid]: 'requested-newsletter-uuid',
          });
        });
    });

    it('uses the newsletter provided through ?newsletter=slug', async function () {
      const defaultNewsletter = await models.Newsletter.getDefaultNewsletter();
      const selectedNewsletter = fixtureManager.get('newsletters', 0);

      assert.notEqual(
        selectedNewsletter.id,
        defaultNewsletter.id,
        'Should use a non-default newsletter for this test',
      );

      const post = testUtils.DataGenerator.forKnex.createPost({
        id: ObjectId().toHexString(),
        title: 'Post with email-only card',
        slug: 'email-only-card',
        mobiledoc:
          '{"version":"0.3.1","atoms":[],"cards":[],"markups":[["a",["href","https://ghost.org"]]],"sections":[[1,"p",[[0,[],0,"Testing "],[0,[0],1,"links"],[0,[],0," in email excerpt and apostrophes \'"]]]]}',
        html: '<p>This is the actual post content...</p>',
        plaintext: 'This is the actual post content...',
        status: 'draft',
        uuid: 'd52c42ae-2755-455c-80ec-70b2ec55c904',
        published_at: new Date(0),
      });

      await models.Post.add(post, { context: { internal: true } });

      await agent
        .get(`email_previews/posts/${post.id}/?newsletter=${selectedNewsletter.slug}`)
        .expectStatus(200)
        .matchHeaderSnapshot({
          'content-version': anyContentVersion,
          etag: anyEtag,
        })
        .matchBodySnapshot(matchEmailPreviewBody)
        .expect(({ body }) => {
          // Extra assert to ensure newsletter is correct
          assert.doesNotMatch(
            body.email_previews[0].html,
            new RegExp(defaultNewsletter.get('name')),
          );
          assert.match(body.email_previews[0].html, new RegExp(selectedNewsletter.name));
          testCleanedSnapshot(body.email_previews[0].html, {
            [selectedNewsletter.uuid]: 'requested-newsletter-uuid',
          });
          testCleanedSnapshot(body.email_previews[0].plaintext, {
            [selectedNewsletter.uuid]: 'requested-newsletter-uuid',
          });
        });
    });

    it('Mobiledoc post email preview renders with all URLs as absolute site URLs', async function () {
      const siteUrl = config.get('url');
      const post = await models.Post.findOne({ slug: 'post-with-all-media-types-mobiledoc' });

      await agent
        .get(`email_previews/posts/${post.id}/`)
        .expectStatus(200)
        .expect(({ body }) => {
          const html = body.email_previews[0].html;
          assert(html.includes(`${siteUrl}/content/images/feature.jpg`));
          assert(html.includes(`${siteUrl}/content/images/inline.jpg`));
          assert(html.includes(`${siteUrl}/content/images/gallery-1.jpg`));
          assert(html.includes(`${siteUrl}/content/images/video-thumb.jpg`));
          assert(html.includes(`${siteUrl}/content/images/audio-thumb.jpg`));
          assert(html.includes(`${siteUrl}/content/images/snippet-inline.jpg`));
          assert(html.includes(`${siteUrl}/content/images/snippet-video-thumb.jpg`));
          assert(html.includes(`${siteUrl}/content/images/snippet-audio-thumb.jpg`));
          assert(!html.includes('__GHOST_URL__'));
        });
    });

    it('Lexical post email preview renders with all URLs as absolute site URLs', async function () {
      const siteUrl = config.get('url');
      const post = await models.Post.findOne({ slug: 'post-with-all-media-types-lexical' });

      await agent
        .get(`email_previews/posts/${post.id}/`)
        .expectStatus(200)
        .expect(({ body }) => {
          const html = body.email_previews[0].html;
          assert(html.includes(`${siteUrl}/content/images/feature.jpg`));
          assert(html.includes(`${siteUrl}/content/images/inline.jpg`));
          assert(html.includes(`${siteUrl}/content/images/gallery-1.jpg`));
          assert(html.includes(`${siteUrl}/content/images/video-thumb.jpg`));
          assert(html.includes(`${siteUrl}/content/images/audio-thumb.jpg`));
          assert(html.includes(`${siteUrl}/content/images/snippet-inline.jpg`));
          assert(html.includes(`${siteUrl}/content/images/snippet-video-thumb.jpg`));
          assert(html.includes(`${siteUrl}/content/images/snippet-audio-thumb.jpg`));
          assert(!html.includes('__GHOST_URL__'));
        });
    });

    it('Mobiledoc post email preview renders with CDN URLs when configured', async function () {
      const cdnUrl = 'https://cdn.example.com/c/site-uuid';
      urlUtilsHelper.stubUrlUtilsWithCdn(
        {
          assetBaseUrls: { media: cdnUrl, files: cdnUrl, image: cdnUrl },
        },
        sinon,
      );

      const post = await models.Post.findOne({ slug: 'post-with-all-media-types-mobiledoc' });

      await agent
        .get(`email_previews/posts/${post.id}/`)
        .expectStatus(200)
        .expect(({ body }) => {
          const html = body.email_previews[0].html;
          assert(html.includes(`${cdnUrl}/content/images/feature.jpg`));
          assert(html.includes(`${cdnUrl}/content/images/inline.jpg`));
          assert(html.includes(`${cdnUrl}/content/images/gallery-1.jpg`));
          assert(html.includes(`${cdnUrl}/content/images/video-thumb.jpg`));
          assert(html.includes(`${cdnUrl}/content/images/audio-thumb.jpg`));
          assert(html.includes(`${cdnUrl}/content/images/snippet-inline.jpg`));
          assert(html.includes(`${cdnUrl}/content/images/snippet-video-thumb.jpg`));
          assert(html.includes(`${cdnUrl}/content/images/snippet-audio-thumb.jpg`));
          assert(!html.includes('__GHOST_URL__'));
        });
    });

    it('Lexical post email preview renders with CDN URLs when configured', async function () {
      const cdnUrl = 'https://cdn.example.com/c/site-uuid';
      urlUtilsHelper.stubUrlUtilsWithCdn(
        {
          assetBaseUrls: { media: cdnUrl, files: cdnUrl, image: cdnUrl },
        },
        sinon,
      );

      const post = await models.Post.findOne({ slug: 'post-with-all-media-types-lexical' });

      await agent
        .get(`email_previews/posts/${post.id}/`)
        .expectStatus(200)
        .expect(({ body }) => {
          const html = body.email_previews[0].html;
          assert(html.includes(`${cdnUrl}/content/images/feature.jpg`));
          assert(html.includes(`${cdnUrl}/content/images/inline.jpg`));
          assert(html.includes(`${cdnUrl}/content/images/gallery-1.jpg`));
          assert(html.includes(`${cdnUrl}/content/images/video-thumb.jpg`));
          assert(html.includes(`${cdnUrl}/content/images/audio-thumb.jpg`));
          assert(html.includes(`${cdnUrl}/content/images/snippet-inline.jpg`));
          assert(html.includes(`${cdnUrl}/content/images/snippet-video-thumb.jpg`));
          assert(html.includes(`${cdnUrl}/content/images/snippet-audio-thumb.jpg`));
          assert(!html.includes('__GHOST_URL__'));
        });
    });

    it('renders a newsletter with the card layout', async function () {
      mockManager.mockLabsEnabled('newsletterDesignOptions');

      const newsletter = await models.Newsletter.add(
        {
          name: 'Card layout newsletter',
          slug: 'card-layout-newsletter',
          layout: 'card',
          card_color: '#1f2430',
          card_corners: 'rounded',
          background_color: '#e8e2d6',
          header_background_color: '#ffe9a8',
          content_width: 'default',
        },
        { context: { internal: true } },
      );
      const post = await models.Post.add(
        testUtils.DataGenerator.forKnex.createPost({
          id: ObjectId().toHexString(),
          title: 'Post in a card',
          slug: 'post-in-a-card',
          lexical: JSON.stringify({
            root: {
              children: [
                {
                  children: [
                    {
                      detail: 0,
                      format: 0,
                      mode: 'normal',
                      style: '',
                      text: 'Card body text',
                      type: 'extended-text',
                      version: 1,
                    },
                  ],
                  direction: 'ltr',
                  format: '',
                  indent: 0,
                  type: 'paragraph',
                  version: 1,
                },
              ],
              direction: 'ltr',
              format: '',
              indent: 0,
              type: 'root',
              version: 1,
            },
          }),
          mobiledoc: null,
          status: 'draft',
          uuid: 'b6a2a3a1-6d5e-4a0e-9a59-7cbd1a7b0c11',
          published_at: new Date(0),
        }),
        { context: { internal: true } },
      );

      try {
        await agent
          .get(`email_previews/posts/${post.id}/?newsletter=${newsletter.get('slug')}`)
          .expectStatus(200)
          .expect(({ body }) => {
            const html = body.email_previews[0].html;

            // The background colour is the page; the content sits on the card
            assert.match(html, /<table[^>]*class="card-page"[^>]*bgcolor="#e8e2d6"/);
            assert.match(html, /<table[^>]*class="card"[^>]*bgcolor="#1f2430"/);
            // Text contrasts with the dark card, not the light page
            assert.match(html, /<p[^>]*color: #ffffff[^>]*>Card body text<\/p>/);

            testCleanedSnapshot(html, {
              [newsletter.get('uuid')]: 'requested-newsletter-uuid',
            });
          });
      } finally {
        await models.Post.destroy({ id: post.id, context: { internal: true } });
        await models.Newsletter.destroy({ id: newsletter.id, context: { internal: true } });
      }
    });
  });

  describe('Transistor card', function () {
    it('links to the example member Transistor page', async function () {
      const lexical = JSON.stringify({
        root: {
          children: [{ type: 'transistor', version: 1 }],
          direction: 'ltr',
          format: '',
          indent: 0,
          type: 'root',
          version: 1,
        },
      });

      const { body: draftBody } = await agent
        .post('posts/')
        .body({
          posts: [{ title: 'Transistor email preview post', status: 'draft', lexical }],
        })
        .expectStatus(201);
      const [draft] = draftBody.posts;

      await agent
        .get(`email_previews/posts/${draft.id}/`)
        .expectStatus(200)
        .expect(({ body }) => {
          const { html } = body.email_previews[0];
          assert.ok(
            html.includes('href="https://partner.transistor.fm/ghost/example-uuid"'),
            'Transistor card should link to the example member page',
          );
        });
    });
  });

  describe('Tier-restricted posts', function () {
    let post;
    let paidTierSlug;

    beforeAll(async function () {
      const paidTier = await models.Product.findOne({ type: 'paid' });
      paidTierSlug = paidTier.get('slug');

      const lexical = JSON.stringify({
        root: {
          children: [
            {
              children: [
                {
                  detail: 0,
                  format: 0,
                  mode: 'normal',
                  style: '',
                  text: 'Free preview text',
                  type: 'text',
                  version: 1,
                },
              ],
              direction: 'ltr',
              format: '',
              indent: 0,
              type: 'paragraph',
              version: 1,
            },
            { type: 'paywall', version: 1 },
            {
              children: [
                {
                  detail: 0,
                  format: 0,
                  mode: 'normal',
                  style: '',
                  text: 'Members only tier content',
                  type: 'text',
                  version: 1,
                },
              ],
              direction: 'ltr',
              format: '',
              indent: 0,
              type: 'paragraph',
              version: 1,
            },
          ],
          direction: 'ltr',
          format: '',
          indent: 0,
          type: 'root',
          version: 1,
        },
      });

      const { body: draftBody } = await agent
        .post('posts/')
        .body({
          posts: [{ title: 'Tier-restricted email preview post', status: 'draft', lexical }],
        })
        .expectStatus(201);
      const [draft] = draftBody.posts;

      const { body: updatedBody } = await agent
        .put(`posts/${draft.id}/`)
        .body({
          posts: [
            {
              id: draft.id,
              updated_at: draft.updated_at,
              visibility: 'tiers',
              tiers: [{ id: paidTier.id }],
            },
          ],
        })
        .expectStatus(200);
      post = updatedBody.posts[0];
    });

    it('renders the full content for the paid member preview', async function () {
      await agent
        .get(`email_previews/posts/${post.id}/?member_status=paid`)
        .expectStatus(200)
        .expect(({ body }) => {
          const { html } = body.email_previews[0];
          assert.ok(
            html.includes('Members only tier content'),
            'paid member preview should include the gated content',
          );
          assert.ok(
            !html.includes('Become a paid member'),
            'paid member preview should not include the paywall CTA',
          );
        });
    });

    it('renders the paywall for the free member preview', async function () {
      await agent
        .get(`email_previews/posts/${post.id}/?member_status=free`)
        .expectStatus(200)
        .expect(({ body }) => {
          const { html } = body.email_previews[0];
          assert.ok(
            html.includes('Free preview text'),
            'free member preview should include the public preview',
          );
          assert.ok(
            !html.includes('Members only tier content'),
            'free member preview should not include the gated content',
          );
          assert.ok(
            html.includes('Become a paid member'),
            'free member preview should include the paywall CTA',
          );
        });
    });

    it('renders content access for the specifically selected tier', async function () {
      await agent
        .get(`email_previews/posts/${post.id}/?member_status=paid&member_tier=${paidTierSlug}`)
        .expectStatus(200)
        .expect(({ body }) => {
          const { html } = body.email_previews[0];
          assert.ok(
            html.includes('Members only tier content'),
            'selected tier preview should include the gated content',
          );
          assert.ok(
            !html.includes('Become a paid member'),
            'selected tier preview should not include the paywall CTA',
          );
        });
    });

    it('renders the paywall for a specifically selected tier without access', async function () {
      await agent
        .get(`email_previews/posts/${post.id}/?member_status=paid&member_tier=missing-tier`)
        .expectStatus(200)
        .expect(({ body }) => {
          const { html } = body.email_previews[0];
          assert.ok(
            !html.includes('Members only tier content'),
            'other tier preview should not include the gated content',
          );
          assert.ok(
            html.includes('Become a paid member'),
            'other tier preview should include the paywall CTA',
          );
        });
    });

    it('rejects an invalid member_status', async function () {
      await agent.get(`email_previews/posts/${post.id}/?member_status=comped`).expectStatus(422);
    });

    it('rejects a repeated member_tier param', async function () {
      // repeated query params parse as an array
      await agent
        .get(
          `email_previews/posts/${post.id}/?member_status=paid&member_tier=${paidTierSlug}&member_tier=other`,
        )
        .expectStatus(422);
    });

    it('maps a legacy memberSegment onto the paid audience', async function () {
      // deprecated param older admin clients send — rewritten to member_status
      await agent
        .get(`email_previews/posts/${post.id}/?memberSegment=${encodeURIComponent('status:-free')}`)
        .expectStatus(200)
        .expect(({ body }) => {
          const { html } = body.email_previews[0];
          assert.ok(
            html.includes('Members only tier content'),
            'legacy paid preview should include the gated content',
          );
        });
    });

    it('maps a legacy memberSegment onto the free audience', async function () {
      await agent
        .get(`email_previews/posts/${post.id}/?memberSegment=${encodeURIComponent('status:free')}`)
        .expectStatus(200)
        .expect(({ body }) => {
          const { html } = body.email_previews[0];
          assert.ok(
            !html.includes('Members only tier content'),
            'legacy free preview should not include the gated content',
          );
          assert.ok(
            html.includes('Become a paid member'),
            'legacy free preview should include the paywall CTA',
          );
        });
    });

    it('rejects an unknown legacy memberSegment', async function () {
      const memberSegment = `status:-free+product:'${paidTierSlug}'`;

      await agent
        .get(`email_previews/posts/${post.id}/?memberSegment=${encodeURIComponent(memberSegment)}`)
        .expectStatus(422);
    });
  });

  describe('As Owner', function () {
    it('can send test email', async function () {
      await agent
        .post(`email_previews/posts/${fixtureManager.get('posts', 0).id}/`)
        .body({
          emails: ['test@ghost.org'],
        })
        .expectStatus(204)
        .matchHeaderSnapshot({
          'content-version': anyContentVersion,
          etag: anyEtag,
        })
        .expectEmptyBody();
    });

    it('gives each test email a fresh random per-recipient Message-Id', async function () {
      const sendTestEmail = () =>
        agent
          .post(`email_previews/posts/${fixtureManager.get('posts', 0).id}/`)
          .body({
            emails: ['test@ghost.org'],
          })
          .expectStatus(204);

      await sendTestEmail();
      await sendTestEmail();

      const mailgunCreateMessageStub = mockManager.getMailgunCreateMessageStub();
      sinon.assert.calledTwice(mailgunCreateMessageStub);
      const messageIds = mailgunCreateMessageStub.getCalls().map((call) => {
        const [, messageData] = call.args;
        assert.equal(messageData['h:Message-Id'], '<%recipient.message_id%>');
        return JSON.parse(messageData['recipient-variables'])['test@ghost.org'].message_id;
      });

      // test emails have no email id, so each send gets a fresh random prefix
      for (const messageId of messageIds) {
        assert.match(messageId, /^[0-9a-f-]{36}\.[a-f0-9]{32}@example\.com$/);
      }
      assert.notEqual(messageIds[0], messageIds[1]);
    });
  });

  describe('As Admin', function () {
    beforeAll(async function () {
      await agent.loginAsAdmin();
    });

    it('can send test email', async function () {
      await agent
        .post(`email_previews/posts/${fixtureManager.get('posts', 0).id}/`)
        .body({
          emails: ['test@ghost.org'],
        })
        .expectStatus(204)
        .matchHeaderSnapshot({
          'content-version': anyContentVersion,
          etag: anyEtag,
        })
        .expectEmptyBody();
    });
  });

  describe('As Editor', function () {
    beforeAll(async function () {
      await agent.loginAsEditor();
    });

    it('can send test email', async function () {
      await agent
        .post(`email_previews/posts/${fixtureManager.get('posts', 0).id}/`)
        .body({
          emails: ['test@ghost.org'],
        })
        .expectStatus(204)
        .matchHeaderSnapshot({
          'content-version': anyContentVersion,
          etag: anyEtag,
        })
        .expectEmptyBody();
    });
  });

  describe('As Author', function () {
    beforeAll(async function () {
      await agent.loginAsAuthor();
    });

    it('cannot send test email', async function () {
      const loggingStub = sinon.stub(logging, 'warn');
      await agent
        .post(`email_previews/posts/${fixtureManager.get('posts', 0).id}/`)
        .body({
          emails: ['test@ghost.org'],
        })
        .expectStatus(403)
        .matchHeaderSnapshot({
          'content-version': anyContentVersion,
          etag: anyEtag,
        })
        .matchBodySnapshot({
          errors: [
            {
              id: anyErrorId,
            },
          ],
        });
      sinon.assert.calledOnce(loggingStub);
    });
  });

  describe('As Contributor', function () {
    beforeAll(async function () {
      await agent.loginAsContributor();
    });

    it('cannot send test email', async function () {
      const loggingStub = sinon.stub(logging, 'warn');
      await agent
        .post(`email_previews/posts/${fixtureManager.get('posts', 0).id}/`)
        .body({
          emails: ['test@ghost.org'],
        })
        .expectStatus(403)
        .matchHeaderSnapshot({
          'content-version': anyContentVersion,
          etag: anyEtag,
        })
        .matchBodySnapshot({
          errors: [
            {
              id: anyErrorId,
            },
          ],
        });
      sinon.assert.calledOnce(loggingStub);
    });
  });
});
