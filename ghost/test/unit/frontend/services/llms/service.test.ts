import assert from 'node:assert/strict';
import UrlUtils from '@tryghost/url-utils';
import {
  createLlmsService,
  // @ts-expect-error This module lacks type definitions.
} from '../../../../../core/frontend/services/llms/service';

type Entry = {
  id: string;
  title: string;
  slug?: string;
  url?: string;
  custom_excerpt?: string;
  plaintext?: string;
  html?: string;
  type?: string;
  updated_at?: string;
  published_at?: string;
  created_at?: string;
  visibility?: string;
};

type BrowseOptions = {
  limit?: number | 'all';
  page?: number;
  [key: string]: unknown;
};

type ReadOptions = {
  id: string;
  context?: { member: unknown };
  [key: string]: unknown;
};

type ApiController = {
  browse?: (options: BrowseOptions) => Promise<unknown>;
  read?: (options: ReadOptions) => Promise<unknown>;
};

type FakeApi = {
  pagesPublic?: ApiController;
  postsPublic?: ApiController;
};

type BrowseCall = { key: string; options: BrowseOptions };

type ServiceOptions = {
  pages?: Entry[];
  posts?: Entry[];
  urlMap?: Record<string, string>;
  settingsCache?: { get: (key: string) => unknown };
  settingsOverrides?: Record<string, unknown>;
  config?: { get: (key: string) => unknown };
  urlUtils?: { urlFor: (options: { relativeUrl: string }, absolute: boolean) => string };
  routing?: { registry: { getRssUrl: () => string | null } };
  api?: FakeApi;
  machinePaymentsService?: unknown;
  fullTxtBudget?: number;
};

describe('Unit: frontend/services/llms/service', function () {
  function createFakeSettingsCache(overrides: Record<string, unknown> = {}) {
    const values: Record<string, unknown> = {
      description: 'Short description',
      is_private: false,
      llms_enabled: true,
      meta_description: 'Meta description',
      title: 'Ghost Site',
    };
    Object.assign(values, overrides);

    return {
      get(key: string) {
        return values[key];
      },
    };
  }

  function createFakeConfig() {
    return {
      get(key: string) {
        const map: Record<string, string> = {
          url: 'http://127.0.0.1:2368',
        };
        return map[key];
      },
    };
  }

  function createFakeApi(pageData: Entry[], postData: Entry[], urlMap: Record<string, string>) {
    function browse(responseKey: 'pages' | 'posts', data: Entry[]) {
      return async function (options: BrowseOptions) {
        const entries = data.map((item) => ({ ...item, url: urlMap[item.id] }));
        const limit = options.limit;
        const page = options.page || 1;

        if (limit === 'all' || limit === undefined) {
          return {
            [responseKey]: entries,
            meta: {
              pagination: {
                page: 1,
                pages: 1,
                limit: 'all',
                total: entries.length,
                prev: null,
                next: null,
              },
            },
          };
        }

        const start = (page - 1) * limit;
        const slice = entries.slice(start, start + limit);
        const hasNext = start + limit < entries.length;

        return {
          [responseKey]: slice,
          meta: {
            pagination: {
              page,
              pages: Math.ceil(entries.length / limit) || 1,
              limit,
              total: entries.length,
              prev: page > 1 ? page - 1 : null,
              next: hasNext ? page + 1 : null,
            },
          },
        };
      };
    }

    return {
      pagesPublic: { browse: browse('pages', pageData) },
      postsPublic: { browse: browse('posts', postData) },
    };
  }

  function createFakeRouting() {
    return {
      registry: {
        getRssUrl() {
          return 'https://example.com/rss/';
        },
      },
    };
  }

  function createFakeUrlUtils() {
    return {
      urlFor(options: { relativeUrl: string }, absolute: boolean) {
        const base = absolute ? 'http://127.0.0.1:2368' : '';
        return `${base}${options.relativeUrl}`;
      },
    };
  }

  function createSubdirUrlUtils() {
    return new UrlUtils({
      getSubdir: () => '/blog',
      getSiteUrl: () => 'https://example.com/blog/',
      getAdminUrl: () => 'https://example.com',
    });
  }

  function createService(opts: ServiceOptions = {}) {
    const pages = opts.pages || [];
    const posts = opts.posts || [];
    const urlMap = opts.urlMap || {};

    return createLlmsService({
      settingsCache: opts.settingsCache || createFakeSettingsCache(opts.settingsOverrides),
      config: opts.config || createFakeConfig(),
      urlUtils: opts.urlUtils || createFakeUrlUtils(),
      routing: opts.routing || createFakeRouting(),
      api: opts.api || createFakeApi(pages, posts, urlMap),
      machinePaymentsService: opts.machinePaymentsService,
      fullTxtBudget: opts.fullTxtBudget,
    });
  }

  it('builds llms.txt with markdown URLs, stable page ordering, and truncated descriptions', async function () {
    const longDescription = 'A'.repeat(320);

    const service = createService({
      pages: [
        {
          id: 'page-b',
          title: 'B Page',
          slug: 'contact',
          custom_excerpt: 'Second page',
          type: 'page',
        },
        {
          id: 'page-a',
          title: 'A Page',
          slug: 'about',
          custom_excerpt: 'First page',
          type: 'page',
        },
      ],
      posts: [
        {
          id: 'post-a',
          title: 'Recent Post',
          slug: 'recent-post',
          custom_excerpt: longDescription,
          type: 'post',
        },
        {
          id: 'post-b',
          title: 'Older Post',
          slug: 'older-post',
          plaintext: 'Older summary',
          type: 'post',
        },
      ],
      urlMap: {
        'page-a': 'https://example.com/about/',
        'page-b': 'https://example.com/contact/',
        'post-a': 'https://example.com/2026/04/recent-post/',
        'post-b': 'https://example.com/2026/03/older-post/',
      },
    });

    const llmsTxt = await service.getLlmsTxt();

    assert.match(llmsTxt, /^# Ghost Site/m);
    assert.match(llmsTxt, /^> Meta description/m);
    assert.match(
      llmsTxt,
      /## Pages[\s\S]*\[A Page\]\(https:\/\/example\.com\/about\.md\)[\s\S]*\[B Page\]\(https:\/\/example\.com\/contact\.md\)/m,
    );
    assert.match(
      llmsTxt,
      /\[Recent Post\]\(https:\/\/example\.com\/2026\/04\/recent-post\.md\) - A{299}…/,
    );
    assert.match(llmsTxt, /## Optional[\s\S]*\[RSS Feed\]\(https:\/\/example\.com\/rss\/\)/m);
    assert.match(llmsTxt, /\[Sitemap\]\(http:\/\/127\.0\.0\.1:\d+\/sitemap\.xml\)/);
  });

  it('returns null when site is private', async function () {
    const service = createService({
      settingsOverrides: { is_private: true },
      pages: [],
      posts: [],
      urlMap: {},
    });

    const result = await service.getLlmsTxt();
    assert.equal(result, null);
  });

  it('returns null when llms_enabled is false', async function () {
    const service = createService({
      settingsOverrides: { llms_enabled: false },
      pages: [],
      posts: [],
      urlMap: {},
    });

    const result = await service.getLlmsTxt();
    assert.equal(result, null);
  });

  it('bounds llms-full.txt at budget and appends a truncation note', async function () {
    const largePageData = [
      {
        id: 'page-a',
        title: 'Large Page',
        slug: 'large-page',
        html: `<p>${'x'.repeat(2000)}</p>`,
        plaintext: 'large page body',
        updated_at: '2026-04-14T00:00:00.000Z',
        type: 'page',
      },
    ];

    const postData = [
      {
        id: 'post-a',
        title: 'Post That Should Not Fit',
        slug: 'post',
        html: '<p>post body</p>',
        plaintext: 'post body',
        updated_at: '2026-04-14T00:00:00.000Z',
        type: 'post',
      },
    ];

    const service = createService({
      pages: largePageData,
      posts: postData,
      fullTxtBudget: 1024,
      urlMap: {
        'page-a': 'https://example.com/about/',
        'post-a': 'https://example.com/post/',
      },
    });

    const llmsFullTxt = await service.getLlmsFullTxt();

    assert.match(llmsFullTxt, /## Pages/);
    assert.doesNotMatch(llmsFullTxt, /## Posts/);
    assert.match(llmsFullTxt, /Truncated after 5 MiB/);
  });

  it('limits llms-full.txt to the latest 500 posts', async function () {
    const posts = Array.from({ length: 600 }, (_, index) => ({
      id: `post-${index}`,
      title: `Post ${index}`,
      slug: `post-${index}`,
      plaintext: `Post ${index} body`,
      type: 'post',
    }));
    const urlMap = Object.fromEntries(
      posts.map((post) => [post.id, `https://example.com/${post.slug}/`]),
    );

    const api = createFakeApi([], posts, urlMap);
    const postBrowseCalls: BrowseOptions[] = [];
    const browsePosts = api.postsPublic.browse;
    if (!browsePosts) {
      throw new Error('expected postsPublic.browse to be available');
    }
    api.postsPublic.browse = (options) => {
      postBrowseCalls.push(options);
      return browsePosts(options);
    };

    const service = createService({ api });

    const llmsFullTxt = await service.getLlmsFullTxt();

    assert.equal(postBrowseCalls.length, 5);
    assert.match(llmsFullTxt, /### Post 499/);
    assert.doesNotMatch(llmsFullTxt, /### Post 500/);
    assert.match(llmsFullTxt, /Includes the latest 500 public posts/);
    assert.match(llmsFullTxt, /Use `\/sitemap\.xml` for the complete archive of public content/);
  });

  it('computes fresh output on every call (no cache)', async function () {
    let callCount = 0;
    const countingBrowse = async () => {
      callCount += 1;
      return { posts: [], pages: [], meta: { pagination: { next: null } } };
    };
    const api = {
      pagesPublic: { browse: countingBrowse },
      postsPublic: { browse: countingBrowse },
    };

    const service = createService({ api });

    await service.getLlmsTxt();
    await service.getLlmsTxt();

    assert.ok(
      callCount >= 4,
      `Expected at least 4 browse calls (2 per getLlmsTxt), got ${callCount}`,
    );
  });

  it('requests tiers relations for llms.txt index entries', async function () {
    const calls: BrowseOptions[] = [];
    const recordingBrowse = async (options: BrowseOptions) => {
      calls.push(options);
      return { posts: [], pages: [], meta: { pagination: { next: null } } };
    };
    const api = {
      pagesPublic: { browse: recordingBrowse },
      postsPublic: { browse: recordingBrowse },
    };

    const service = createService({ api });

    await service.getLlmsTxt();

    assert.equal(calls.length, 2);
    assert.equal(calls[0].include, 'tiers');
    assert.equal(calls[1].include, 'tiers');
  });

  it('requests tiers relations for llms-full.txt entries', async function () {
    const calls: BrowseOptions[] = [];
    const recordingBrowse = async (options: BrowseOptions) => {
      calls.push(options);
      return { posts: [], pages: [], meta: { pagination: { next: null } } };
    };
    const api = {
      pagesPublic: { browse: recordingBrowse },
      postsPublic: { browse: recordingBrowse },
    };

    const service = createService({ api });

    await service.getLlmsFullTxt();

    assert.equal(calls.length, 2);
    assert.equal(calls[0].include, 'tiers');
    assert.equal(calls[1].include, 'tiers');
  });

  describe('fetchPublicEntry', function () {
    it('calls the correct controller for pages vs posts', async function () {
      const calls: { controller: string; opts: ReadOptions }[] = [];
      const fakeApi = {
        pagesPublic: {
          read: async (opts: ReadOptions) => {
            calls.push({ controller: 'pages', opts });
            return { pages: [{ id: 'p1', title: 'Page' }] };
          },
        },
        postsPublic: {
          read: async (opts: ReadOptions) => {
            calls.push({ controller: 'posts', opts });
            return { posts: [{ id: 'p2', title: 'Post' }] };
          },
        },
      };

      const service = createService({ api: fakeApi, pages: [], posts: [], urlMap: {} });

      const page = await service.fetchPublicEntry('pages', 'p1');
      assert.equal(page.title, 'Page');
      assert.equal(calls[0].controller, 'pages');
      assert.equal(calls[0].opts.id, 'p1');
      assert.equal(calls[0].opts.formats, 'html');
      assert.equal(calls[0].opts.include, 'authors,tags,tiers');

      const post = await service.fetchPublicEntry('posts', 'p2');
      assert.equal(post.title, 'Post');
      assert.equal(calls[1].controller, 'posts');
    });

    it('forwards member context', async function () {
      let capturedContext: ReadOptions['context'];
      const fakeApi = {
        postsPublic: {
          read: async (opts: ReadOptions) => {
            capturedContext = opts.context;
            return { posts: [{ id: 'p1' }] };
          },
        },
      };

      const service = createService({ api: fakeApi, pages: [], posts: [], urlMap: {} });
      const member = { id: 'member-1' };
      await service.fetchPublicEntry('posts', 'p1', member);

      assert.deepEqual(capturedContext, { member });
    });

    it('returns null when entry not found', async function () {
      const fakeApi = {
        postsPublic: {
          read: async () => ({ posts: [] }),
        },
      };

      const service = createService({ api: fakeApi, pages: [], posts: [], urlMap: {} });
      const result = await service.fetchPublicEntry('posts', 'missing');
      assert.equal(result, null);
    });
  });

  it('filters out entries that resolve to /404/', async function () {
    const service = createService({
      posts: [
        { id: 'post-good', title: 'Good Post', slug: 'good', type: 'post' },
        { id: 'post-bad', title: 'Bad Post', slug: 'bad', type: 'post' },
      ],
      urlMap: {
        'post-good': 'https://example.com/good/',
        'post-bad': 'https://example.com/404/',
      },
      pages: [],
    });

    const llmsTxt = await service.getLlmsTxt();

    assert.match(llmsTxt, /Good Post/);
    assert.doesNotMatch(llmsTxt, /Bad Post/);
  });

  it('fetches index content through the public Posts/Pages API, not the model layer', async function () {
    const calls: BrowseCall[] = [];
    const recordingBrowse = (key: 'pages' | 'posts') => async (options: BrowseOptions) => {
      calls.push({ key, options });
      return { [key]: [], meta: { pagination: { next: null } } };
    };
    const api = {
      pagesPublic: { browse: recordingBrowse('pages') },
      postsPublic: { browse: recordingBrowse('posts') },
    };

    const service = createService({ api });

    await service.getLlmsTxt();

    const pageCall = calls.find((call) => call.key === 'pages');
    const postCall = calls.find((call) => call.key === 'posts');

    assert.ok(pageCall, 'expected pagesPublic.browse to be called');
    assert.ok(postCall, 'expected postsPublic.browse to be called');
    assert.equal(pageCall.options.filter, 'status:published');
    assert.equal(postCall.options.filter, 'status:published');
    assert.equal(pageCall.options.limit, 20);
    assert.equal(postCall.options.limit, 100);
    assert.equal(pageCall.options.order, 'id asc');
    assert.equal(postCall.options.order, 'published_at desc');
    assert.deepEqual(pageCall.options.context, { member: null });
    assert.deepEqual(postCall.options.context, { member: null });
    assert.equal(postCall.options.formats, 'plaintext');
    assert.equal(
      postCall.options.fields,
      'id,title,slug,custom_excerpt,featured,published_at,url,visibility',
    );
    assert.equal(postCall.options.include, 'tiers');
  });

  it('requests narrow fields and html for llms-full.txt entries', async function () {
    const calls: BrowseCall[] = [];
    const recordingBrowse = (key: 'pages' | 'posts') => async (options: BrowseOptions) => {
      calls.push({ key, options });
      return { [key]: [], meta: { pagination: { next: null } } };
    };
    const api = {
      pagesPublic: { browse: recordingBrowse('pages') },
      postsPublic: { browse: recordingBrowse('posts') },
    };

    const service = createService({ api });

    await service.getLlmsFullTxt();

    const postCall = calls.find((call) => call.key === 'posts');

    assert.ok(postCall, 'expected postsPublic.browse to be called');
    assert.equal(postCall.options.formats, 'html');
    assert.equal(
      postCall.options.fields,
      'id,title,slug,featured,published_at,updated_at,created_at,url,visibility,custom_excerpt',
    );
    assert.equal(postCall.options.limit, 100);
  });

  it('includes the .md discoverability line and llms-full link in llms.txt', async function () {
    const service = createService({
      pages: [{ id: 'page-a', title: 'About', slug: 'about', type: 'page' }],
      posts: [{ id: 'post-a', title: 'Hello', slug: 'hello', type: 'post' }],
      urlMap: {
        'page-a': 'https://example.com/about/',
        'post-a': 'https://example.com/hello/',
      },
    });

    const llmsTxt = await service.getLlmsTxt();

    assert.match(llmsTxt, /Append `\.md` to any post or page URL/);
    assert.match(
      llmsTxt,
      /## Optional[\s\S]*\[Full content of pages and posts\]\(http:\/\/127\.0\.0\.1:\d+\/llms-full\.txt\)/m,
    );
  });

  it('points the llms.txt intro at llms-full.txt under the subdirectory', async function () {
    const service = createService({ urlUtils: createSubdirUrlUtils() });

    const llmsTxt = await service.getLlmsTxt();

    assert.match(llmsTxt, /Use `\/blog\/llms-full\.txt` for consolidated page and post context\./);
  });

  it('prefixes the .md example path with the subdirectory', async function () {
    const service = createService({ urlUtils: createSubdirUrlUtils() });

    const llmsTxt = await service.getLlmsTxt();
    const llmsFullTxt = await service.getLlmsFullTxt();

    assert.match(llmsTxt, /\(for example, `\/blog\/example-post\.md`\)/);
    assert.match(llmsFullTxt, /\(for example, `\/blog\/example-post\.md`\)/);
  });

  it('points the truncation footer at the sitemap under the subdirectory and stays within budget', async function () {
    const service = createService({
      pages: [
        {
          id: 'page-a',
          title: 'Large Page',
          slug: 'large-page',
          html: `<p>${'x'.repeat(2000)}</p>`,
          plaintext: 'large page body',
          type: 'page',
        },
      ],
      fullTxtBudget: 1024,
      urlUtils: createSubdirUrlUtils(),
      urlMap: { 'page-a': 'https://example.com/blog/large-page/' },
    });

    const llmsFullTxt = await service.getLlmsFullTxt();

    assert.match(llmsFullTxt, /Truncated after 5 MiB\. Use `\/blog\/sitemap\.xml`/);
    assert.ok(Buffer.byteLength(llmsFullTxt, 'utf8') <= 1024);
  });

  it('points the recent posts footer at the sitemap under the subdirectory', async function () {
    const posts = Array.from({ length: 501 }, (_, index) => ({
      id: `post-${index}`,
      title: `Post ${index}`,
      slug: `post-${index}`,
      plaintext: `Post ${index} body`,
      type: 'post',
    }));
    const urlMap = Object.fromEntries(
      posts.map((post) => [post.id, `https://example.com/blog/${post.slug}/`]),
    );
    const service = createService({ posts, urlMap, urlUtils: createSubdirUrlUtils() });

    const llmsFullTxt = await service.getLlmsFullTxt();

    assert.match(llmsFullTxt, /Includes the latest 500 public posts\. Use `\/blog\/sitemap\.xml`/);
  });

  it('includes the .md discoverability line in llms-full.txt', async function () {
    const service = createService({
      pages: [],
      posts: [
        {
          id: 'post-a',
          title: 'Hello',
          slug: 'hello',
          html: '<p>Body</p>',
          plaintext: 'Body',
          type: 'post',
        },
      ],
      urlMap: { 'post-a': 'https://example.com/hello/' },
    });

    const llmsFullTxt = await service.getLlmsFullTxt();

    assert.match(llmsFullTxt, /Append `\.md` to any post or page URL/);
  });

  it('lists free-members-only posts in the llms.txt index with their teaser', async function () {
    const service = createService({
      pages: [],
      posts: [
        {
          id: 'post-m',
          title: 'Members Post',
          slug: 'members-post',
          custom_excerpt: 'Public teaser',
          plaintext: '',
          visibility: 'members',
          type: 'post',
        },
      ],
      urlMap: { 'post-m': 'https://example.com/members-post/' },
    });

    const llmsTxt = await service.getLlmsTxt();

    assert.match(
      llmsTxt,
      /\[Members Post\]\(https:\/\/example\.com\/members-post\.md\) - Public teaser/,
    );
  });

  it('lists paid posts in llms.txt regardless of machine payments', async function () {
    const posts = [
      {
        id: 'post-p',
        title: 'Paid Post',
        slug: 'paid-post',
        custom_excerpt: 'Paywalled teaser',
        visibility: 'paid',
        type: 'post',
      },
    ];
    const urlMap = { 'post-p': 'https://example.com/paid-post/' };

    const service = createService({ pages: [], posts, urlMap });
    assert.match(
      await service.getLlmsTxt(),
      /\[Paid Post\]\(https:\/\/example\.com\/paid-post\.md\) - Paywalled teaser/,
    );
  });

  it('includes free preview and notice for gated posts in llms-full.txt', async function () {
    const service = createService({
      pages: [],
      posts: [
        {
          id: 'post-m',
          title: 'Members Post',
          slug: 'members-post',
          custom_excerpt: 'Public teaser',
          html: '<p>Free preview above the wall</p>',
          plaintext: 'Free preview above the wall',
          visibility: 'members',
          type: 'post',
        },
        {
          id: 'post-p',
          title: 'Paid Post',
          slug: 'paid-post',
          custom_excerpt: 'Paywalled teaser',
          html: '',
          plaintext: '',
          visibility: 'paid',
          type: 'post',
        },
      ],
      urlMap: {
        'post-m': 'https://example.com/members-post/',
        'post-p': 'https://example.com/paid-post/',
      },
    });

    const llmsFullTxt = await service.getLlmsFullTxt();

    assert.match(
      llmsFullTxt,
      /### Members Post[\s\S]*Free preview above the wall[\s\S]*This post is for subscribers only\./,
    );
    assert.match(
      llmsFullTxt,
      /### Paid Post[\s\S]*Paywalled teaser[\s\S]*This post is for paying subscribers only\./,
    );
  });

  it('bounds the llms.txt index to the size budget', async function () {
    // ~2KB of excerpt per post; 1000 posts would be ~2MB unbounded, but the
    // index budget (~50KB) caps it well before that.
    const posts = Array.from({ length: 1000 }, (_, index) => ({
      id: `post-${index}`,
      title: `Post ${index}`,
      slug: `post-${index}`,
      custom_excerpt: 'x'.repeat(280),
      type: 'post',
    }));
    const urlMap = Object.fromEntries(
      posts.map((post) => [post.id, `https://example.com/${post.slug}/`]),
    );

    const service = createService({ pages: [], posts, urlMap });

    const llmsTxt = await service.getLlmsTxt();

    assert.ok(
      Buffer.byteLength(llmsTxt, 'utf8') <= 50 * 1024,
      `expected <= 50KB, got ${Buffer.byteLength(llmsTxt, 'utf8')}`,
    );
    // Optional section is always retained even when posts fill the budget.
    assert.match(llmsTxt, /## Optional/);
    assert.match(llmsTxt, /\[Sitemap\]/);
  });
});
