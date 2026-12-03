import assert from 'node:assert/strict';
import {
  parseRouteSettings,
  serializeRouteSettings,
} from '../../../../../core/server/services/route-settings/route-settings-parser';
import parseYaml from '../../../../../core/server/services/route-settings/yaml-parser';
import { buildRouteSettings } from './route-settings-fixture';

// The raw objects here have no YAML text behind them, so an empty source is attached.
const parse = (raw: unknown) => parseRouteSettings(raw, '');

describe('services/route-settings/route-settings-parser', function () {
  describe('parseRouteSettings', function () {
    it('handles null/undefined input', function () {
      assert.deepEqual(parse(null), {
        routes: [],
        collections: [],
        taxonomies: {},
        yamlSource: '',
      });
      assert.deepEqual(parse(undefined), {
        routes: [],
        collections: [],
        taxonomies: {},
        yamlSource: '',
      });
    });

    it('handles empty object', function () {
      assert.deepEqual(parse({}), { routes: [], collections: [], taxonomies: {}, yamlSource: '' });
    });

    it('handles empty sections', function () {
      assert.deepEqual(parse({ routes: null, collections: null, taxonomies: null }), {
        routes: [],
        collections: [],
        taxonomies: {},
        yamlSource: '',
      });
    });

    describe('routes', function () {
      it('parses bare string route as template route', function () {
        const result = parse({
          routes: { '/about/': 'about' },
        });

        assert.deepEqual(result.routes, [
          { type: 'template', path: '/about/', templates: ['about'] },
        ]);
      });

      it('parses object route with template string', function () {
        const result = parse({
          routes: { '/me/': { template: 'me' } },
        });

        assert.deepEqual(result.routes, [{ type: 'template', path: '/me/', templates: ['me'] }]);
      });

      it('parses object route with template array', function () {
        const result = parse({
          routes: { '/about/': { template: ['about', 'default'] } },
        });

        assert.deepEqual(result.routes, [
          { type: 'template', path: '/about/', templates: ['about', 'default'] },
        ]);
      });

      it('parses template route with no template key as empty templates', function () {
        const result = parse({
          routes: { '/rss/': { content_type: 'text/xml' } },
        });

        assert.deepEqual(result.routes, [
          { type: 'template', path: '/rss/', templates: [], contentType: 'text/xml' },
        ]);
      });

      it('parses route with data', function () {
        const result = parse({
          routes: { '/food/': { template: 'food', data: 'tag.food' } },
        });

        assert.deepEqual(result.routes, [
          { type: 'template', path: '/food/', templates: ['food'], data: 'tag.food' },
        ]);
      });

      it('detects channel route via controller: channel', function () {
        const result = parse({
          routes: {
            '/featured/': { controller: 'channel', filter: 'featured:true', template: 'featured' },
          },
        });

        assert.deepEqual(result.routes, [
          { type: 'channel', path: '/featured/', templates: ['featured'], filter: 'featured:true' },
        ]);
      });

      it('leaves rss unset on channel route when not specified', function () {
        const result = parse({
          routes: { '/featured/': { controller: 'channel', filter: 'featured:true' } },
        });

        assert.equal(Object.hasOwn(result.routes[0], 'rss'), false);
      });

      it('respects explicit rss: true on channel route', function () {
        const result = parse({
          routes: { '/featured/': { controller: 'channel', filter: 'featured:true', rss: true } },
        });

        assert.deepEqual(result.routes, [
          {
            type: 'channel',
            path: '/featured/',
            templates: [],
            filter: 'featured:true',
            rss: true,
          },
        ]);
      });

      it('treats route with filter but no controller as template route', function () {
        const result = parse({
          routes: { '/latest/': { template: 'latest', filter: 'featured:true' } },
        });

        assert.equal(result.routes[0].type, 'template');
      });

      it('respects explicit rss: false on channel route', function () {
        const result = parse({
          routes: { '/featured/': { controller: 'channel', filter: 'featured:true', rss: false } },
        });

        assert.deepEqual(result.routes, [
          {
            type: 'channel',
            path: '/featured/',
            templates: [],
            filter: 'featured:true',
            rss: false,
          },
        ]);
      });

      it('parses channel route with all properties', function () {
        const result = parse({
          routes: {
            '/channel/': {
              controller: 'channel',
              filter: 'tag:channel',
              order: 'published_at desc',
              limit: 10,
              template: 'channel',
              data: 'tag.channel',
              rss: true,
            },
          },
        });

        assert.deepEqual(result.routes, [
          {
            type: 'channel',
            path: '/channel/',
            templates: ['channel'],
            filter: 'tag:channel',
            order: 'published_at desc',
            limit: 10,
            data: 'tag.channel',
            rss: true,
          },
        ]);
      });

      it('parses multiple routes preserving order', function () {
        const result = parse({
          routes: {
            '/about/': 'about',
            '/contact/': 'contact',
            '/featured/': { controller: 'channel', filter: 'featured:true' },
          },
        });

        assert.equal(result.routes.length, 3);
        assert.equal(result.routes[0].path, '/about/');
        assert.equal(result.routes[1].path, '/contact/');
        assert.equal(result.routes[2].path, '/featured/');
      });
    });

    describe('collections', function () {
      it('parses basic collection', function () {
        const result = parse({
          collections: { '/': { permalink: '/{slug}/' } },
        });

        assert.deepEqual(result.collections, [{ path: '/', permalink: '/{slug}/', templates: [] }]);
      });

      it('parses collection with template', function () {
        const result = parse({
          collections: { '/': { permalink: '/{slug}/', template: 'index' } },
        });

        assert.deepEqual(result.collections, [
          { path: '/', permalink: '/{slug}/', templates: ['index'] },
        ]);
      });

      it('parses collection with all properties', function () {
        const result = parse({
          collections: {
            '/podcast/': {
              permalink: '/podcast/{slug}/',
              template: ['podcast', 'index'],
              filter: 'tag:podcast',
              order: 'published_at desc',
              limit: 12,
              rss: false,
              data: 'tag.podcast',
            },
          },
        });

        assert.deepEqual(result.collections, [
          {
            path: '/podcast/',
            permalink: '/podcast/{slug}/',
            templates: ['podcast', 'index'],
            filter: 'tag:podcast',
            order: 'published_at desc',
            limit: 12,
            rss: false,
            data: 'tag.podcast',
          },
        ]);
      });

      it('parses multiple collections', function () {
        const result = parse({
          collections: {
            '/podcast/': { permalink: '/podcast/{slug}/' },
            '/': { permalink: '/{slug}/' },
          },
        });

        assert.equal(result.collections.length, 2);
        assert.equal(result.collections[0].path, '/podcast/');
        assert.equal(result.collections[1].path, '/');
      });
    });

    describe('taxonomies', function () {
      it('parses taxonomies', function () {
        const result = parse({
          taxonomies: { tag: '/tag/{slug}/', author: '/author/{slug}/' },
        });

        assert.deepEqual(result.taxonomies, {
          tag: '/tag/{slug}/',
          author: '/author/{slug}/',
        });
      });

      it('parses partial taxonomies', function () {
        const result = parse({
          taxonomies: { tag: '/categories/{slug}/' },
        });

        assert.deepEqual(result.taxonomies, { tag: '/categories/{slug}/' });
      });
    });

    describe('data passthrough', function () {
      it('preserves data shortform string', function () {
        const result = parse({
          routes: { '/food/': { template: 'food', data: 'tag.food' } },
        });

        assert.equal(result.routes[0].data, 'tag.food');
      });

      it('preserves data longform object', function () {
        const data = {
          featured: { resource: 'posts', type: 'browse', filter: 'featured:true' },
          main_tag: 'tag.getting-started',
        };
        const result = parse({
          routes: { '/featured/': { template: 'featured', data } },
        });

        assert.deepEqual(result.routes[0].data, data);
      });
    });

    describe('keeps {slug} notation', function () {
      it('does not convert {slug} to :slug in collection permalink', function () {
        const result = parse({
          collections: { '/': { permalink: '/{slug}/' } },
        });

        assert.equal(result.collections[0].permalink, '/{slug}/');
      });

      it('does not convert {slug} to :slug in taxonomy', function () {
        const result = parse({
          taxonomies: { tag: '/tag/{slug}/' },
        });

        assert.equal(result.taxonomies.tag, '/tag/{slug}/');
      });
    });

    describe('legacy YAML coercions', function () {
      it('coerces digit-only string limits to numbers in collections', function () {
        const result = parse({
          collections: { '/': { permalink: '/{slug}/', template: 'index', limit: '100' } },
        });

        assert.deepEqual(result.collections, [
          { path: '/', permalink: '/{slug}/', templates: ['index'], limit: 100 },
        ]);
      });

      it('coerces digit-only string limits to numbers in channel routes', function () {
        const result = parse({
          routes: { '/podcast/': { controller: 'channel', limit: '5' } },
        });

        assert.deepEqual(result.routes, [
          { type: 'channel', path: '/podcast/', templates: [], limit: 5 },
        ]);
      });

      it('coerces digit-only string limits to numbers in browse data entries', function () {
        const result = parse({
          routes: {
            '/podcast/': {
              template: 'podcast',
              data: { episodes: { type: 'browse', resource: 'posts', limit: '15' } },
            },
          },
        });

        assert.deepEqual(result.routes, [
          {
            type: 'template',
            path: '/podcast/',
            templates: ['podcast'],
            data: { episodes: { type: 'browse', resource: 'posts', limit: 15 } },
          },
        ]);
      });

      it('still rejects non-numeric string limits', function () {
        assert.throws(() => {
          parse({ collections: { '/': { permalink: '/{slug}/', limit: 'banana' } } });
        }, /The following definition "collections\['\/'\]\.limit" is invalid: limit must be a number or "all" \(e\.g\. limit: 5\), but the text "banana" was provided\./);
      });

      it('still accepts the literal "all" limit', function () {
        const result = parse({
          collections: { '/': { permalink: '/{slug}/', limit: 'all' } },
        });

        assert.equal(result.collections[0].limit, 'all');
      });

      it('treats empty optional scalars as unset in collections', function () {
        const result = parse({
          collections: {
            '/': {
              permalink: '/{slug}/',
              template: 'index',
              filter: null,
              order: null,
              limit: null,
              rss: null,
            },
          },
        });

        assert.deepEqual(result.collections, [
          { path: '/', permalink: '/{slug}/', templates: ['index'] },
        ]);
      });

      it('treats empty optional scalars as unset in routes', function () {
        const result = parse({
          routes: {
            '/podcast/': {
              controller: 'channel',
              filter: null,
              order: null,
              limit: null,
              rss: null,
            },
          },
        });

        assert.deepEqual(result.routes, [{ type: 'channel', path: '/podcast/', templates: [] }]);
      });

      it('treats empty optional scalars as unset in browse data entries', function () {
        const result = parse({
          routes: {
            '/podcast/': {
              template: 'podcast',
              data: {
                episodes: {
                  type: 'browse',
                  resource: 'posts',
                  filter: null,
                  order: null,
                  limit: null,
                  include: null,
                },
              },
            },
          },
        });

        assert.deepEqual(result.routes, [
          {
            type: 'template',
            path: '/podcast/',
            templates: ['podcast'],
            data: { episodes: { type: 'browse', resource: 'posts' } },
          },
        ]);
      });

      it('treats an empty template as unset in collections', function () {
        const result = parse({
          collections: {
            '/anime/': { permalink: '/anime/{slug}/', template: null, filter: 'primary_tag:anime' },
          },
        });

        assert.deepEqual(result.collections, [
          {
            path: '/anime/',
            permalink: '/anime/{slug}/',
            templates: [],
            filter: 'primary_tag:anime',
          },
        ]);
      });

      it('treats an empty content_type as unset', function () {
        const result = parse({
          routes: { '/rss/': { template: 'rss', content_type: null } },
        });

        assert.deepEqual(result.routes, [{ type: 'template', path: '/rss/', templates: ['rss'] }]);
      });
    });

    describe('default-routes.yaml', function () {
      it('correctly parses the default routes.yaml content', function () {
        const result = parse({
          routes: null,
          collections: { '/': { permalink: '/{slug}/', template: 'index' } },
          taxonomies: { tag: '/tag/{slug}/', author: '/author/{slug}/' },
        });

        assert.deepEqual(result, {
          routes: [],
          collections: [
            {
              path: '/',
              permalink: '/{slug}/',
              templates: ['index'],
            },
          ],
          taxonomies: {
            tag: '/tag/{slug}/',
            author: '/author/{slug}/',
          },
          yamlSource: '',
        });
      });
    });

    describe('parsed from YAML text', function () {
      it('parses a representative routes.yaml', function () {
        const yamlSource = `routes:
  /about/: about
  /features/:
    template: [features, page]
    data: page.features
  /podcast/rss/:
    template: podcast/rss
    content_type: text/xml
  /news/:
    controller: channel
    filter: tag:news+featured:true
    order: published_at desc
    limit: 10
    rss: false
    data:
      featured:
        type: browse
        resource: posts
        filter: featured:true
        limit: "3"
      intro:
        type: read
        resource: pages
        slug: news-intro

collections:
  /blog/:
    permalink: /blog/{year}/{slug}/
    template: blog
    filter: primary_tag:blog
    order: published_at asc
    limit: all
    data: tag.blog
  /:
    permalink: /{slug}/
    template: [home, index]
    rss: true

taxonomies:
  tag: /topic/{slug}/
  author: /writer/{slug}/
`;

        assert.deepEqual(parseRouteSettings(parseYaml(yamlSource), yamlSource), {
          routes: [
            { type: 'template', path: '/about/', templates: ['about'] },
            {
              type: 'template',
              path: '/features/',
              templates: ['features', 'page'],
              data: 'page.features',
            },
            {
              type: 'template',
              path: '/podcast/rss/',
              templates: ['podcast/rss'],
              contentType: 'text/xml',
            },
            {
              type: 'channel',
              path: '/news/',
              templates: [],
              filter: 'tag:news+featured:true',
              order: 'published_at desc',
              limit: 10,
              rss: false,
              data: {
                featured: {
                  type: 'browse',
                  resource: 'posts',
                  filter: 'featured:true',
                  limit: 3,
                },
                intro: { type: 'read', resource: 'pages', slug: 'news-intro' },
              },
            },
          ],
          collections: [
            {
              path: '/blog/',
              permalink: '/blog/{year}/{slug}/',
              templates: ['blog'],
              filter: 'primary_tag:blog',
              order: 'published_at asc',
              limit: 'all',
              data: 'tag.blog',
            },
            { path: '/', permalink: '/{slug}/', templates: ['home', 'index'], rss: true },
          ],
          taxonomies: { tag: '/topic/{slug}/', author: '/writer/{slug}/' },
          yamlSource,
        });
      });

      // No validated field can hold a Date, but js-yaml makes one from an
      // unquoted timestamp; it must still be rejected rather than stringified.
      it('still rejects an unquoted timestamp in a string field', function () {
        const yamlSource = 'collections:\n  /:\n    permalink: /{slug}/\n    filter: 2024-01-01\n';

        assert.throws(() => parseRouteSettings(parseYaml(yamlSource), yamlSource), {
          errorType: 'ValidationError',
          message: /a date was provided/,
        });
      });
    });
  });

  describe('serializeRouteSettings', function () {
    it('serializes empty settings', function () {
      const settings = buildRouteSettings({ routes: [], collections: [], taxonomies: {} });
      const yaml = serializeRouteSettings(settings);

      assert.ok(yaml.includes('routes: null'));
      assert.ok(yaml.includes('collections: null'));
      assert.ok(yaml.includes('taxonomies: null'));
    });

    it('serializes simple template route as bare string', function () {
      const settings = buildRouteSettings({
        routes: [{ type: 'template', path: '/about/', templates: ['about'] }],
        collections: [],
        taxonomies: {},
      });
      const yaml = serializeRouteSettings(settings);

      assert.ok(yaml.includes('/about/: about'));
    });

    it('serializes channel route as object with controller: channel', function () {
      const settings = buildRouteSettings({
        routes: [
          {
            type: 'channel',
            path: '/featured/',
            templates: ['featured'],
            filter: 'featured:true',
            rss: true,
          },
        ],
        collections: [],
        taxonomies: {},
      });
      const yaml = serializeRouteSettings(settings);

      assert.ok(yaml.includes('/featured/:'));
      assert.ok(yaml.includes('template: featured'));
      assert.ok(yaml.includes('controller: channel'));
      assert.ok(yaml.includes('filter: featured:true'));
    });

    it('does not emit rss when unset (default)', function () {
      const settings = buildRouteSettings({
        routes: [{ type: 'channel', path: '/ch/', templates: [], filter: 'f' }],
        collections: [],
        taxonomies: {},
      });
      const yaml = serializeRouteSettings(settings);

      assert.ok(!yaml.includes('rss:'));
    });

    it('emits rss when explicitly true', function () {
      const settings = buildRouteSettings({
        routes: [{ type: 'channel', path: '/ch/', templates: [], filter: 'f', rss: true }],
        collections: [],
        taxonomies: {},
      });
      const yaml = serializeRouteSettings(settings);

      assert.ok(yaml.includes('rss: true'));
    });

    it('emits rss when false', function () {
      const settings = buildRouteSettings({
        routes: [{ type: 'channel', path: '/ch/', templates: [], filter: 'f', rss: false }],
        collections: [],
        taxonomies: {},
      });
      const yaml = serializeRouteSettings(settings);

      assert.ok(yaml.includes('rss: false'));
    });

    it('serializes collection', function () {
      const settings = buildRouteSettings({
        routes: [],
        collections: [{ path: '/', permalink: '/{slug}/', templates: ['index'] }],
        taxonomies: {},
      });
      const yaml = serializeRouteSettings(settings);

      assert.ok(yaml.includes('permalink: /{slug}/'));
      assert.ok(yaml.includes('template: index'));
    });

    it('serializes taxonomies', function () {
      const settings = buildRouteSettings({
        routes: [],
        collections: [],
        taxonomies: { tag: '/tag/{slug}/', author: '/author/{slug}/' },
      });
      const yaml = serializeRouteSettings(settings);

      assert.ok(yaml.includes('tag: /tag/{slug}/'));
      assert.ok(yaml.includes('author: /author/{slug}/'));
    });

    it('roundtrips through parse → serialize → parse', function () {
      const original = buildRouteSettings({
        routes: [
          { type: 'template', path: '/about/', templates: ['about'] },
          {
            type: 'channel',
            path: '/featured/',
            templates: ['featured'],
            filter: 'featured:true',
            rss: true,
            data: 'tag.featured',
          },
          // A :param key becomes a YAML mapping key containing a colon,
          // which only became expressible once keys accepted :param.
          { type: 'channel', path: '/author/:slug/', templates: ['author'], data: 'author.%s' },
        ],
        collections: [
          { path: '/', permalink: '/{slug}/', templates: ['index'] },
          {
            path: '/podcast/',
            permalink: '/podcast/{slug}/',
            templates: ['podcast'],
            filter: 'tag:podcast',
          },
          { path: '/locations/:location/', permalink: '/locations/{slug}/', templates: ['tag'] },
        ],
        taxonomies: { tag: '/tag/{slug}/', author: '/author/{slug}/' },
      });

      const yamlStr = serializeRouteSettings(original);
      const reparsed = parseRouteSettings(require('js-yaml').load(yamlStr), yamlStr);

      assert.deepEqual(reparsed, original);
    });

    it('roundtrips through yaml → parse → serialize → yaml', function () {
      const originalYaml = [
        'routes:',
        '  /about/: about',
        '  /featured/:',
        '    template: featured',
        '    controller: channel',
        '    filter: featured:true',
        'collections:',
        '  /:',
        '    permalink: /{slug}/',
        '    template: index',
        '  /podcast/:',
        '    permalink: /podcast/{slug}/',
        '    template: podcast',
        '    filter: tag:podcast',
        'taxonomies:',
        '  tag: /tag/{slug}/',
        '  author: /author/{slug}/',
        '',
      ].join('\n');

      const parsed = parse(require('js-yaml').load(originalYaml));
      const reserialized = serializeRouteSettings(parsed);

      assert.equal(reserialized, originalYaml);
    });

    it('roundtrips the sample routes.yaml from Downloads', function () {
      const raw = {
        routes: {
          '/signup/': 'members/signup',
          '/signin/': 'members/signin',
          '/account/': 'members/account',
        },
        collections: { '/': { permalink: '/{slug}/', template: 'index' } },
        taxonomies: { tag: '/tag/{slug}/', author: '/author/{slug}/' },
      };

      const parsed = parse(raw);
      const yamlStr = serializeRouteSettings(parsed);
      const reparsed = parse(require('js-yaml').load(yamlStr));

      assert.deepEqual(reparsed, parsed);
    });
  });

  describe('determinism', function () {
    // The parsed model feeds the schema integrity canary, which md5s it, so
    // the same config must always serialize identically — regardless of the
    // order the operator wrote the properties in.
    const complexConfig = {
      routes: {
        '/about/': 'about',
        '/api/': { template: 'api', content_type: 'application/json' },
        '/featured/': {
          controller: 'channel',
          filter: 'featured:true',
          template: 'featured',
          rss: true,
          data: 'tag.featured',
        },
        '/reader/': {
          template: 'reader',
          data: { entry: { type: 'read', resource: 'posts', slug: 'welcome', redirect: false } },
        },
      },
      collections: {
        '/': { permalink: '/{primary_author}/{slug}/', template: 'index' },
        '/podcast/': {
          permalink: '/podcast/{slug}/',
          template: 'podcast',
          filter: 'tag:podcast',
          rss: false,
        },
      },
      taxonomies: { tag: '/tag/{slug}/', author: '/author/{slug}/' },
    };

    it('serializes identically across repeated parses of the same config', function () {
      const first = parse(structuredClone(complexConfig));
      const second = parse(structuredClone(complexConfig));

      assert.equal(JSON.stringify(first), JSON.stringify(second));
    });

    it('serializes identically when the operator orders route properties differently', function () {
      const orderedOneWay = {
        routes: {
          '/featured/': {
            controller: 'channel',
            filter: 'featured:true',
            template: 'featured',
            rss: true,
            data: 'tag.featured',
          },
        },
        collections: { '/': { permalink: '/{slug}/', template: 'index' } },
        taxonomies: {},
      };
      const orderedAnotherWay = {
        routes: {
          '/featured/': {
            data: 'tag.featured',
            rss: true,
            template: 'featured',
            filter: 'featured:true',
            controller: 'channel',
          },
        },
        collections: { '/': { template: 'index', permalink: '/{slug}/' } },
        taxonomies: {},
      };

      assert.equal(JSON.stringify(parse(orderedOneWay)), JSON.stringify(parse(orderedAnotherWay)));
    });
  });
});
