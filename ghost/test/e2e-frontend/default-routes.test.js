// # Default Frontend Routing Test
// These tests check the default out-of-the-box behavior of Ghost is working as expected.

// Test Structure
// As it stands, these tests depend on the database, and as such are integration tests.
// Mocking out the models to not touch the DB would turn these into unit tests, and should probably be done in future,
// But then again testing real code, rather than mock code, might be more useful...
const assert = require('node:assert/strict');
const { assertExists } = require('../utils/assertions');
const sinon = require('sinon');
const supertest = require('supertest');
const moment = require('moment');
const cheerio = require('cheerio');
const _ = require('lodash');
const testUtils = require('../utils');
const configUtils = require('../utils/config-utils');
const config = require('../../core/shared/config');
const settingsCache = require('../../core/shared/settings-cache');
const { cardAssets } = require('../../core/frontend/services/assets-minification');
const ghostVersion = require('@tryghost/version');
const origCache = _.cloneDeep(settingsCache);

function assertCorrectFrontendHeaders(res) {
  assert.equal(res.headers['x-cache-invalidate'], undefined);
  assert.equal(res.headers['X-CSRF-Token'], undefined);
  assert.equal(res.headers['set-cookie'], undefined);
  assertExists(res.headers.date);
}

describe('Default Frontend routing', function () {
  let request;

  afterEach(function () {
    sinon.restore();
  });

  beforeAll(async function () {
    await testUtils.startGhost();
    request = supertest.agent(configUtils.config.get('url'));
  });

  describe('Error', function () {
    it('should 404 for unknown post', async function () {
      await request
        .get('/spectacular/')
        .expect('Cache-Control', testUtils.cacheRules.noCache)
        .expect(404)
        .expect(/Page not found/)
        .expect(assertCorrectFrontendHeaders);
    });

    it('should 404 for unknown file', async function () {
      await request
        .get('/content/images/some/file/that/doesnt-exist.jpg')
        .expect('Cache-Control', testUtils.cacheRules.noCache)
        .expect(404)
        .expect(/Image not found/)
        .expect(assertCorrectFrontendHeaders);
    });
  });

  describe('Main Routes', function () {
    it('/ should respond with valid HTML', async function () {
      await request
        .get('/')
        .expect('Content-Type', /html/)
        .expect('Cache-Control', testUtils.cacheRules.public)
        .expect(200)
        .expect(assertCorrectFrontendHeaders)
        .expect((res) => {
          const $ = cheerio.load(res.text);

          // NOTE: "Ghost" is the title from the settings.
          assert.equal($('title').text(), 'Ghost');

          assert.equal($('body.home-template').length, 1);
          assert.equal($('article.post').length, 7);

          assert(!res.text.includes('__GHOST_URL__'));
        });
    });

    it('/author/ghost/ should respond with valid HTML', async function () {
      await request
        .get('/author/ghost/')
        .expect('Content-Type', /html/)
        .expect('Cache-Control', testUtils.cacheRules.public)
        .expect(200)
        .expect(assertCorrectFrontendHeaders)
        .expect((res) => {
          const $ = cheerio.load(res.text);

          // NOTE: "Ghost" is the title from the settings.
          assert.equal($('title').text(), 'Ghost - Ghost');

          assert.equal($('body.author-template').length, 1);
          assert.equal($('article.post').length, 7);
          assert.equal($('article.tag-getting-started').length, 7);

          assert(!res.text.includes('__GHOST_URL__'));
        });
    });

    it('/tag/getting-started/ should respond with valid HTML', async function () {
      await request
        .get('/tag/getting-started/')
        .expect('Content-Type', /html/)
        .expect('Cache-Control', testUtils.cacheRules.public)
        .expect(200)
        .expect(assertCorrectFrontendHeaders)
        .expect((res) => {
          const $ = cheerio.load(res.text);

          // NOTE: "Ghost" is the title from the settings.
          assert.equal($('title').text(), 'Getting Started - Ghost');

          assert.equal($('body.tag-template').length, 1);
          assert.equal($('article.post').length, 7);
          assert.equal($('article.tag-getting-started').length, 7);

          assert(!res.text.includes('__GHOST_URL__'));
        });
    });
  });

  describe('Gift preview routes', function () {
    beforeAll(async function () {
      await testUtils.createPost({
        post: {
          title: 'Gift a subscription',
          slug: 'gift',
          status: 'published',
          type: 'page',
        },
      });
    });

    it('does not intercept /gift/ when no token is provided — a custom page at that slug renders', async function () {
      await request
        .get('/gift/')
        .expect('Content-Type', /html/)
        .expect(200)
        .expect(assertCorrectFrontendHeaders)
        .expect((res) => {
          const $ = cheerio.load(res.text);

          assert.match($('title').text(), /Gift a subscription/);
        });
    });

    it('still handles /gift/<token> via the gift-preview controller (invalid token redirects to homepage)', async function () {
      await request.get('/gift/this-token-does-not-exist').expect(302).expect('Location', /\/$/);
    });

    it('serves the Portal gift card textures with an immutable cache header', async function () {
      for (const filename of ['gift-card-orb.webp', 'gift-card-noise.webp']) {
        await request
          .get(`/gift/assets/${filename}`)
          .expect(200)
          .expect('Content-Type', 'image/webp')
          .expect('Cache-Control', 'public, max-age=31536000, immutable');
      }
    });
  });

  describe('Single post', function () {
    it('/welcome/ should respond with valid HTML', async function () {
      await request
        .get('/welcome/')
        .expect('Content-Type', /html/)
        .expect('Cache-Control', testUtils.cacheRules.public)
        .expect(200)
        .expect(assertCorrectFrontendHeaders)
        .expect((res) => {
          // Test that head and body have rendered something...
          assert(
            res.text.includes(
              '<title>Start here for a quick overview of everything you need to know</title>',
            ),
          );
          assert.match(
            res.text,
            /<h1[^>]*?>Start here for a quick overview of everything you need to know<\/h1>/,
          );
          // We should write a single test for this, or encapsulate it as an assertion
          // E.g. assertDoesNotContainInvalidUrls(res.text)
          assert(!res.text.includes('__GHOST_URL__'));
        });
    });

    it('should not work with date permalinks', async function () {
      // get today's date
      const date = moment().format('YYYY/MM/DD');

      await request
        .get('/' + date + '/welcome/')
        .expect('Cache-Control', testUtils.cacheRules.noCache)
        .expect(404)
        .expect(/Page not found/)
        .expect(assertCorrectFrontendHeaders);
    });
  });

  describe('Post edit', function () {
    it('should redirect to editor', async function () {
      await request
        .get('/welcome/edit/')
        .expect('Location', /ghost\/#\/editor\/\w+/)
        .expect('Cache-Control', testUtils.cacheRules.public)
        .expect(302)
        .expect(assertCorrectFrontendHeaders);
    });

    it('should 404 for non-edit parameter', async function () {
      await request
        .get('/welcome/notedit/')
        .expect('Cache-Control', testUtils.cacheRules.noCache)
        .expect(404)
        .expect(/Page not found/)
        .expect(assertCorrectFrontendHeaders);
    });

    describe('Admin Redirects Disabled', function () {
      beforeAll(async function () {
        configUtils.set('admin:redirects', false);

        await testUtils.startGhost();
        request = supertest.agent(configUtils.config.get('url'));
      });

      afterAll(async function () {
        await configUtils.restore();

        await testUtils.startGhost();
        request = supertest.agent(configUtils.config.get('url'));
      });

      it('/edit/ should NOT redirect to the editor', async function () {
        await request
          .get('/welcome/edit/')
          .expect('Cache-Control', testUtils.cacheRules.noCache)
          .expect(404)
          .expect(assertCorrectFrontendHeaders);
      });
    });
  });

  describe('/ghost/ redirects', function () {
    describe('with separate admin and admin:redirects=false', function () {
      beforeAll(async function () {
        configUtils.set('admin:redirects', false);
        configUtils.set('admin:url', 'http://localhost:9999');

        await testUtils.startGhost();
        request = supertest.agent(configUtils.config.get('url'));
      });

      afterAll(async function () {
        await configUtils.restore();

        await testUtils.startGhost();
        request = supertest.agent(configUtils.config.get('url'));
      });

      it('/ghost/ should NOT redirect', async function () {
        await request
          .get('/ghost/')
          .expect('Cache-Control', testUtils.cacheRules.noCache)
          .expect(404)
          .expect(assertCorrectFrontendHeaders);
      });

      it('/ghost/api/settings/site/ should NOT redirect', async function () {
        await request
          .get('/ghost/api/settings/site/')
          .expect('Cache-Control', testUtils.cacheRules.noCache)
          .expect(404)
          .expect(assertCorrectFrontendHeaders);
      });
    });

    describe('with separate admin and admin:redirects=true', function () {
      beforeAll(async function () {
        configUtils.set('admin:redirects', true);
        configUtils.set('admin:url', 'http://localhost:9999');

        await testUtils.startGhost();
        request = supertest.agent(configUtils.config.get('url'));
      });

      afterAll(async function () {
        await configUtils.restore();

        await testUtils.startGhost();
        request = supertest.agent(configUtils.config.get('url'));
      });

      it('/ghost should redirect to external admin SPA', async function () {
        await request
          .get('/ghost')
          .expect('Location', 'http://localhost:9999/ghost/')
          .expect(301)
          .expect(assertCorrectFrontendHeaders);
      });

      it('/ghost/ should redirect to external admin SPA', async function () {
        await request
          .get('/ghost/')
          .expect('Location', 'http://localhost:9999/ghost/')
          .expect(301)
          .expect(assertCorrectFrontendHeaders);
      });

      it('/ghost/api/admin/site/ (known path) should redirect to external admin API route', async function () {
        await request
          .get('/ghost/api/admin/site/')
          .expect('Location', 'http://localhost:9999/ghost/api/admin/site/')
          .expect(301)
          .expect(assertCorrectFrontendHeaders);
      });

      it('/ghost/api/new-endpoint/ (unknown path) should redirect to external admin API route', async function () {
        await request
          .get('/ghost/api/new-endpoint/')
          .expect('Location', 'http://localhost:9999/ghost/api/new-endpoint/')
          .expect(301)
          .expect(assertCorrectFrontendHeaders);
      });
    });
  });

  describe('AMP post', function () {
    // AMP is no longer supported as of v6.0, so we only check the case in which it's disabled
    describe('AMP Disabled', function () {
      it('/amp/ should redirect to regular post, including any query params', async function () {
        await request
          .get('/welcome/amp/?ref=a')
          .expect('Location', '/welcome/?ref=a')
          .expect(301)
          .expect(assertCorrectFrontendHeaders);
      });
    });
  });

  describe('RSS', function () {
    it('should 301 redirect with CC=1year without slash', function () {
      request
        .get('/rss')
        .expect('Location', '/rss/')
        .expect('Cache-Control', testUtils.cacheRules.year)
        .expect(301)
        .expect(assertCorrectFrontendHeaders);
    });

    it('should get 301 redirect with CC=1year to /rss/ from /feed/', function () {
      request
        .get('/feed/')
        .expect('Location', '/rss/')
        .expect('Cache-Control', testUtils.cacheRules.year)
        .expect(301)
        .expect(assertCorrectFrontendHeaders);
    });

    it('/rss/ should serve an RSS feed', async function () {
      await request
        .get('/rss/')
        .expect(200)
        .expect('Cache-Control', testUtils.cacheRules.public)
        .expect('Content-Type', 'application/rss+xml; charset=utf-8')
        .expect(assertCorrectFrontendHeaders)
        .expect((res) => {
          assert.match(
            res.text,
            /<!\[CDATA\[Start here for a quick overview of everything you need to know\]\]>/,
          );
          assert(!res.text.includes('__GHOST_URL__'));
        });
    });

    it('/author/ghost/rss/ should serve an RSS feed', async function () {
      await request
        .get('/author/ghost/rss/')
        .expect(200)
        .expect('Cache-Control', testUtils.cacheRules.public)
        .expect('Content-Type', 'application/rss+xml; charset=utf-8')
        .expect(assertCorrectFrontendHeaders)
        .expect((res) => {
          assert.match(
            res.text,
            /<!\[CDATA\[Start here for a quick overview of everything you need to know\]\]>/,
          );
          assert(!res.text.includes('__GHOST_URL__'));
        });
    });

    it('/tag/getting-started/rss/ should serve an RSS feed', async function () {
      await request
        .get('/tag/getting-started/rss/')
        .expect(200)
        .expect('Cache-Control', testUtils.cacheRules.public)
        .expect('Content-Type', 'application/rss+xml; charset=utf-8')
        .expect(assertCorrectFrontendHeaders)
        .expect((res) => {
          assert.match(
            res.text,
            /<!\[CDATA\[Start here for a quick overview of everything you need to know\]\]>/,
          );
          assert(!res.text.includes('__GHOST_URL__'));
        });
    });
  });

  describe('Static assets', function () {
    it('should retrieve theme assets', async function () {
      await request
        .get('/assets/built/screen.css')
        .expect('Cache-Control', testUtils.cacheRules.year)
        .expect(200)
        .expect(assertCorrectFrontendHeaders);
    });

    it('should retrieve default robots.txt', async function () {
      const res = await request
        .get('/robots.txt')
        .expect('Cache-Control', testUtils.cacheRules.hour)
        .expect('ETag', /[0-9a-f]{32}/i)
        .expect(200)
        .expect(assertCorrectFrontendHeaders);

      assert.equal(
        res.text,
        'User-agent: *\n' +
          `Sitemap: ${config.get('url')}/sitemap.xml\nDisallow: /ghost/\n` +
          'Disallow: /email/\n' +
          'Disallow: /members/api/comments/counts/\n' +
          'Disallow: /r/\n' +
          'Disallow: /webmentions/receive/\n' +
          'Disallow: /.ghost/analytics/api/\n',
      );
    });

    it('should retrieve default favicon.ico', async function () {
      await request
        .get('/favicon.ico')
        .expect('Cache-Control', testUtils.cacheRules.day)
        .expect('ETag', /[0-9a-f]{32}/i)
        .expect(200)
        .expect(assertCorrectFrontendHeaders);
    });

    it('should retrieve card assets', async function () {
      const css = await request
        .get('/public/cards.min.css')
        .expect('Cache-Control', testUtils.cacheRules.year)
        .expect('Content-Type', 'text/css')
        .expect(200)
        .expect(assertCorrectFrontendHeaders);

      assert.match(css.text, /\.kg-/);

      await request
        .get('/public/cards.min.js')
        .expect('Content-Type', 'application/javascript')
        .expect(200);
    });

    it('should serve card assets under the same hash the page rendered', async function () {
      const page = await request.get('/').expect(200);
      const href = cheerio.load(page.text)('link[href*="cards.min.css"]').attr('href');

      assertExists(href);

      const [, renderedHash] = href.match(/\?v=([^&#]+)/);

      // The hash is derived from the bundle contents, so it must survive a
      // restart and match across processes — see card-assets.js
      const asset = await request.get(`/public/cards.min.css?v=${renderedHash}`).expect(200);
      assert.equal(asset.headers.etag, `"${renderedHash}"`);
    });

    it('should 404 card assets when the theme has asked for none', async function () {
      // What a theme with `card_assets: false` leaves us with — there's no
      // bundle to serve, so there's nothing at this URL
      sinon.stub(cardAssets, 'getBundle').returns(null);

      await request.get('/public/cards.min.css').expect(404);
      await request.get('/public/cards.min.js').expect(404);
    });
  });

  describe('Site Map', function () {
    beforeAll(async function () {
      await testUtils.teardownDb();
      await testUtils.initData();
      await testUtils.initFixtures('posts');
    });

    it('should serve sitemap.xml', async function () {
      await request
        .get('/sitemap.xml')
        .expect(200)
        .expect('Cache-Control', testUtils.cacheRules.hour)
        .expect('Content-Type', 'text/xml; charset=utf-8')
        .expect(assertCorrectFrontendHeaders)
        .expect((res) => {
          assert.match(res.text, /sitemapindex/);
          assert(!res.text.includes('__GHOST_URL__'));
        });
    });

    it('should serve sitemap-posts.xml', async function () {
      await request
        .get('/sitemap-posts.xml')
        .expect(200)
        .expect('Cache-Control', testUtils.cacheRules.hour)
        .expect('Content-Type', 'text/xml; charset=utf-8')
        .expect(assertCorrectFrontendHeaders)
        .expect((res) => {
          assert.match(res.text, /urlset/);
          assert(!res.text.includes('__GHOST_URL__'));
        });
    });

    it('should serve sitemap-pages.xml', async function () {
      await request
        .get('/sitemap-pages.xml')
        .expect(200)
        .expect('Cache-Control', testUtils.cacheRules.hour)
        .expect('Content-Type', 'text/xml; charset=utf-8')
        .expect(assertCorrectFrontendHeaders)
        .expect((res) => {
          assert.match(res.text, /urlset/);
          // CASE: the index page should always be present in pages sitemap
          assert(res.text.includes(`<loc>${config.get('url')}/</loc>`));
          assert(!res.text.includes('__GHOST_URL__'));
        });
    });

    it('should serve sitemap-tags.xml', async function () {
      await request
        .get('/sitemap-tags.xml')
        .expect(200)
        .expect('Cache-Control', testUtils.cacheRules.hour)
        .expect('Content-Type', 'text/xml; charset=utf-8')
        .expect(assertCorrectFrontendHeaders)
        .expect((res) => {
          assert.match(res.text, /urlset/);
          assert(!res.text.includes('__GHOST_URL__'));
        });
    });

    it('should serve sitemap-users.xml', async function () {
      await request
        .get('/sitemap-users.xml')
        .expect(200)
        .expect('Cache-Control', testUtils.cacheRules.hour)
        .expect('Content-Type', 'text/xml; charset=utf-8')
        .expect(assertCorrectFrontendHeaders)
        .expect((res) => {
          assert.match(res.text, /urlset/);
          assert(!res.text.includes('__GHOST_URL__'));
        });
    });

    it('should serve sitemap.xsl', async function () {
      await request
        .get('/sitemap.xsl')
        .expect(200)
        .expect('Cache-Control', testUtils.cacheRules.day)
        .expect('Content-Type', 'text/xsl')
        .expect(assertCorrectFrontendHeaders)
        .expect((res) => {
          assert.match(res.text, /urlset/);
          assert(!res.text.includes('__GHOST_URL__'));
        });
    });
  });

  describe('Private Blogging', function () {
    beforeEach(function () {
      sinon.stub(settingsCache, 'get').callsFake(function (key, options) {
        if (key === 'is_private') {
          return true;
        }
        if (key === 'password') {
          return 'abc123';
        }
        return origCache.get(key, options);
      });
    });

    it('/ should redirect to /private/', async function () {
      await request
        .get('/')
        .expect('Location', '/private/?r=%2F')
        .expect(302)
        .expect(assertCorrectFrontendHeaders);
    });

    it('/welcome/ should redirect to /private/', async function () {
      await request
        .get('/welcome/')
        .expect('Location', '/private/?r=%2Fwelcome%2F')
        .expect(302)
        .expect(assertCorrectFrontendHeaders);
    });

    it('/private/?r=%2Fwelcome%2F should not redirect', async function () {
      await request
        .get('/private/?r=%2Fwelcome%2F')
        .expect(200)
        .expect(assertCorrectFrontendHeaders)
        .expect((res) => {
          const $ = cheerio.load(res.text);
          assert.equal($('meta[name="generator"]').attr('content'), `Ghost ${ghostVersion.safe}`);
        });
    });

    it('should redirect, NOT 404 for private route with extra path', async function () {
      await request
        .get('/private/welcome/')
        .expect('Location', '/private/?r=%2Fprivate%2Fwelcome%2F')
        .expect(302)
        .expect(assertCorrectFrontendHeaders);
    });

    it('should still serve private RSS feed', async function () {
      await request
        .get(`/${settingsCache.get('public_hash')}/rss/`)
        .expect(200)
        .expect('Cache-Control', testUtils.cacheRules.private)
        .expect('Content-Type', 'application/rss+xml; charset=utf-8')
        .expect(assertCorrectFrontendHeaders)
        .expect((res) => {
          assert.match(
            res.text,
            /<!\[CDATA\[Start here for a quick overview of everything you need to know\]\]>/,
          );
        });
    });

    it('should still serve private tag RSS feed', async function () {
      await request
        .get(`/tag/getting-started/${settingsCache.get('public_hash')}/rss/`)
        .expect(200)
        .expect('Cache-Control', testUtils.cacheRules.private)
        .expect('Content-Type', 'application/rss+xml; charset=utf-8')
        .expect(assertCorrectFrontendHeaders)
        .expect((res) => {
          assert.match(
            res.text,
            /<!\[CDATA\[Start here for a quick overview of everything you need to know\]\]>/,
          );
        });
    });

    it('should redirect, NOT 404 for private tag RSS feed with extra path', async function () {
      await request
        .get(`/tag/getting-started/${settingsCache.get('public_hash')}/rss/hack/`)
        .expect(
          'Location',
          `/private/?r=%2Ftag%2Fgetting-started%2F${settingsCache.get('public_hash')}%2Frss%2Fhack%2F`,
        )
        .expect(302)
        .expect(assertCorrectFrontendHeaders);
    });

    // NOTE: this case is covered by extra error handling, and cannot be unit tested
    it('should redirect, NOT 404 for unknown private RSS feed', async function () {
      // NOTE: the redirect will be to /hack/rss because we strip the hash from the URL before trying to serve RSS
      // This isn't ideal, but it's better to expose this internal logic than it is a 404 page
      await request
        .get(`/hack/${settingsCache.get('public_hash')}/rss/`)
        .expect('Location', '/private/?r=%2Fhack%2Frss%2F')
        .expect(302)
        .expect(assertCorrectFrontendHeaders);
    });

    // NOTE: this test extends the unit test, checking that there is no other robots.txt middleware overriding private blogging
    it('should serve private robots.txt', async function () {
      await request
        .get('/robots.txt')
        .expect('Cache-Control', 'public, max-age=3600')
        .expect(200)
        .expect(assertCorrectFrontendHeaders)
        .expect((res) => {
          assert(res.text.includes('User-agent: *\nDisallow: /'));
        });
    });

    it('serves theme files under /assets/ without a session', async function () {
      await supertest(configUtils.config.get('url'))
        .get('/assets/built/screen.css')
        .expect('Cache-Control', testUtils.cacheRules.year)
        .expect('Content-Type', /css/)
        .expect(200)
        .expect(assertCorrectFrontendHeaders);

      await supertest(configUtils.config.get('url'))
        .head('/assets/built/screen.css')
        .expect('Content-Type', /css/)
        .expect(200);
    });

    it('redirects other methods under /assets/ to /private/', async function () {
      await supertest(configUtils.config.get('url'))
        .post('/assets/built/screen.css')
        .expect('Location', '/private/?r=%2Fassets%2Fbuilt%2Fscreen.css')
        .expect(302);
    });

    it('redirects a missing file under /assets/ to /private/', async function () {
      await supertest(configUtils.config.get('url'))
        .get('/assets/built/missing.css')
        .expect('Location', '/private/?r=%2Fassets%2Fbuilt%2Fmissing.css')
        .expect(302);
    });

    describe('with a grant', function () {
      const privateSiteAccess = require('../../core/shared/private-site-access');
      let grant;
      let site;

      beforeEach(function () {
        grant = privateSiteAccess.createGrant().grant;
        // No cookie jar, so each request starts without a session
        site = supertest(configUtils.config.get('url'));
      });

      it('serves a page to a request with the grant header, without a cookie', async function () {
        await site
          .get('/welcome/')
          .set('x-ghost-private-grant', grant)
          .expect(200)
          .expect('Cache-Control', testUtils.cacheRules.private)
          .expect(assertCorrectFrontendHeaders)
          .expect((res) => {
            assert.equal(cheerio.load(res.text)('body.post-template').length, 1);
          });

        await site.get('/welcome/').expect('Location', '/private/?r=%2Fwelcome%2F').expect(302);
      });

      it('serves a page preview to a request with the grant header', async function () {
        await site
          .post('/')
          .set('x-ghost-preview', 'c=%23ff0000')
          .set('x-ghost-private-grant', grant)
          .expect(200)
          .expect(assertCorrectFrontendHeaders)
          .expect((res) => {
            assert.equal(cheerio.load(res.text)('body.home-template').length, 1);
          });
      });

      it('redirects a request with a bad grant header to /private/', async function () {
        await site
          .get('/welcome/')
          .set('x-ghost-private-grant', 'bad-grant')
          .expect('Location', '/private/?r=%2Fwelcome%2F')
          .expect(302);
      });

      it('lets the admin origin send the grant header', async function () {
        configUtils.set('admin:url', 'https://admin.example.com');

        try {
          const res = await site
            .options('/')
            .set('Origin', 'https://admin.example.com')
            .set('Access-Control-Request-Method', 'POST')
            .set('Access-Control-Request-Headers', 'x-ghost-preview,x-ghost-private-grant')
            .expect(204);

          assert.equal(res.headers['access-control-allow-origin'], 'https://admin.example.com');
          const allowedHeaders = res.headers['access-control-allow-headers']
            .split(',')
            .map((header) => header.trim().toLowerCase());
          assert.ok(allowedHeaders.includes('x-ghost-private-grant'));
        } finally {
          await configUtils.restore();
        }
      });

      it('exchanges the grant at /private/ for a session', async function () {
        const res = await site
          .get(`/private/?grant=${grant}&r=%2Fwelcome%2F%3Fref%3Demail`)
          .expect('Location', '/welcome/?ref=email')
          .expect('Cache-Control', 'no-store')
          .expect(302);

        const cookie = res.headers['set-cookie'].find((value) =>
          value.startsWith('ghost-private='),
        );
        assert.ok(cookie);
        assert.doesNotMatch(cookie, /partitioned/i);
        assert.match(cookie, /; samesite=lax/i);
        assert.doesNotMatch(res.headers.location, /grant/);

        await site
          .get('/welcome/')
          .set('Cookie', cookie.split(';')[0])
          .expect(200)
          .expect((page) => {
            assert.equal(cheerio.load(page.text)('body.post-template').length, 1);
          });
      });

      it('sends a visitor with a session to r when the grant does not work', async function () {
        const res = await site.get(`/private/?grant=${grant}&r=%2F`).expect(302);
        const cookie = res.headers['set-cookie']
          .find((value) => value.startsWith('ghost-private='))
          .split(';')[0];

        await site
          .get('/private/?grant=bad-grant&r=%2Fwelcome%2F')
          .set('Cookie', cookie)
          .expect('Location', '/welcome/')
          .expect(302);
      });

      it('sets a partitioned cookie when the site is served over https', async function () {
        const res = await site
          .get(`/private/?grant=${grant}&r=%2F`)
          .set('X-Forwarded-Proto', 'https')
          .expect('Location', '/')
          .expect(302);

        const cookie = res.headers['set-cookie'].find((value) =>
          value.startsWith('ghost-private='),
        );
        assert.match(cookie, /; secure/i);
        assert.match(cookie, /; partitioned/i);
        assert.match(cookie, /; samesite=none/i);
      });

      it('keeps the redirect on the site', async function () {
        await site
          .get(`/private/?grant=${grant}&r=${encodeURIComponent('https://example.com/welcome/')}`)
          .expect('Location', '/welcome/')
          .expect(302);
      });

      it('shows the access code page for a bad grant', async function () {
        await site
          .get('/private/?grant=bad-grant&r=%2F')
          .expect(200)
          .expect(assertCorrectFrontendHeaders)
          .expect((res) => {
            assert.equal(cheerio.load(res.text)('form.gh-private-access-form').length > 0, true);
          });
      });

      it('leaves cookies from the access code form unpartitioned', async function () {
        const res = await site
          .post('/private/?r=%2F')
          .set('X-Forwarded-Proto', 'https')
          .type('form')
          .send({ password: 'abc123' })
          .expect('Location', '/')
          .expect(302);

        const cookie = res.headers['set-cookie'].find((value) =>
          value.startsWith('ghost-private='),
        );
        assert.match(cookie, /; secure/i);
        assert.match(cookie, /; samesite=none/i);
        assert.doesNotMatch(cookie, /partitioned/i);
      });
    });
  });
});
