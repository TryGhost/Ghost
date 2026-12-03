import { describe, expect, it } from 'vitest';

import { checkAdminApiRequest } from '../../src/bridge/resolve.ts';
import type { FetchMethod } from '../../src/bridge/rules.ts';
import { APP_PERMISSION_KEYS, type AppPermissionKey } from '../../src/scopes.ts';

const ID = '5ddc9141c35e7700383b2937';
const root = new URL('https://site.example/ghost/api/admin/');

// Every scope but post:read_stats. A test that needs it passes its own set.
const APPROVED = new Set(APP_PERMISSION_KEYS.filter((name) => name !== 'post:read_stats'));

interface Sent {
  method?: FetchMethod;
  body?: string;
  approved?: ReadonlySet<AppPermissionKey>;
}

/** The query the bridge sends for a request, or why a check refused it. */
function sent(path: string, { method = 'GET', body, approved = APPROVED }: Sent = {}) {
  const result = checkAdminApiRequest({ path, method, body }, root, approved);
  if (result.problem === 'blocked') {
    return { refused: result.detail };
  }
  expect(result.problem, path).toBeUndefined();
  return (result as { url: URL }).url.search;
}

const refused = (detail: string | RegExp) => ({
  refused: typeof detail === 'string' ? detail : expect.stringMatching(detail),
});

// A check uses isRoute() to tell which route a request is for, as Ghost's server does.
// The tests of isRoute() are in app-routes.test.ts.
describe('matching a request to a route', () => {
  const emailed = (method: FetchMethod, path: string) =>
    sent(`${path}?newsletter=weekly`, { method });

  it('checks a route with an :id only for an object id, and sends any other path for Ghost to refuse', () => {
    expect(emailed('PUT', `/posts/${ID}/`)).toMatchObject({ refused: expect.any(String) });
    for (const id of [ID.toUpperCase(), 'bulk', 'not-an-object-id']) {
      expect(emailed('PUT', `/posts/${id}/`), id).toBeTypeOf('string');
    }
    expect(emailed('PUT', '/posts/a/b/')).toBeTypeOf('string');
  });

  it('matches fixed segments in any case, with or without a trailing slash', () => {
    for (const path of ['/posts', '/posts/', '/POSTS/', '/Posts']) {
      expect(emailed('POST', path), path).toMatchObject({ refused: expect.any(String) });
    }
    expect(sent('/Posts/SLUG/welcome?include=sentiment')).toMatchObject({
      refused: expect.any(String),
    });
  });
});

describe('re-rendering a post or converting it to Lexical', () => {
  it('refuses the two parameters on a post or page write', () => {
    for (const [method, path, parameter] of [
      ['PUT', `/posts/${ID}/?force_rerender=true`, 'force_rerender'],
      ['PUT', `/pages/${ID}/?convert_to_lexical=true`, 'convert_to_lexical'],
      ['POST', '/posts/?convert_to_lexical=true', 'convert_to_lexical'],
      ['POST', '/pages/?force_rerender', 'force_rerender'],
    ] as const) {
      const pathname = path.split('?')[0];
      expect(sent(path, { method }), `${method} ${path}`).toEqual(
        refused(`Apps can't use the ${parameter} parameter on ${method} ${pathname}`),
      );
    }
  });
});

describe('emailing a post or writing HTML as its content', () => {
  it('refuses the three parameters on a post or page write', () => {
    for (const [method, path, parameter] of [
      ['PUT', `/posts/${ID}/?newsletter=weekly`, 'newsletter'],
      ['PUT', `/posts/${ID}/?formats=lexical&email_segment=all`, 'email_segment'],
      ['PUT', `/pages/${ID}/?email_segment=status:free`, 'email_segment'],
      ['POST', '/posts/?source=html', 'source'],
      ['POST', '/pages/?source=html', 'source'],
      ['PUT', `/posts/${ID}/?source=html`, 'source'],
      ['PUT', `/posts/${ID}/?newsletter`, 'newsletter'],
    ] as const) {
      const pathname = path.split('?')[0];
      expect(sent(path, { method }), `${method} ${path}`).toEqual(
        refused(`Apps can't use the ${parameter} parameter on ${method} ${pathname}`),
      );
    }
  });

  // Ghost ignores a parameter a route doesn't read, so the bridge sends it as written.
  it('sends every other parameter, and those three on any other route', () => {
    for (const [method, path] of [
      ['PUT', `/posts/${ID}/?formats=lexical&include=tags&save_revision=true`],
      ['PUT', `/posts/${ID}/?anything=else`],
      ['PUT', `/posts/${ID}/?NEWSLETTER=weekly`],
      ['PUT', `/tags/${ID}/?include=count.posts&formats=lexical&source=html`],
      ['GET', '/posts/?newsletter=weekly'],
      ['DELETE', `/posts/${ID}/?newsletter=weekly`],
    ] as const) {
      expect(sent(path, { method }), `${method} ${path}`).toBeTypeOf('string');
    }
  });
});

describe('script in a write', () => {
  const write = (path: string, body: unknown, method: FetchMethod = 'POST') =>
    sent(path, { method, body: typeof body === 'string' ? body : JSON.stringify(body) });

  it('refuses code injection with any value, on posts, pages and tags, at any depth', () => {
    for (const kind of ['posts', 'pages', 'tags'] as const) {
      for (const field of ['codeinjection_head', 'codeinjection_foot']) {
        for (const value of ['<script></script>', '', null]) {
          expect(write(`/${kind}/`, { [kind]: [{ [field]: value }] }), `${kind} ${field}`).toEqual(
            refused(`Apps can't send ${field} to POST /${kind}/`),
          );
        }
      }
    }
    expect(
      write(
        `/posts/${ID}/`,
        { posts: [{ tags: [{ name: 'x', codeinjection_foot: '<script>' }] }] },
        'PUT',
      ),
    ).toEqual(refused(`Apps can't send codeinjection_foot to PUT /posts/${ID}/`));
  });

  it('refuses mobiledoc unless it is null', () => {
    for (const mobiledoc of ['{"cards":[]}', {}, '']) {
      expect(write('/posts/', { posts: [{ mobiledoc }] })).toEqual(
        refused("Apps can't send mobiledoc to POST /posts/"),
      );
    }
    expect(write('/posts/', { posts: [{ title: 'x', mobiledoc: null }] })).toBeTypeOf('string');
  });

  it('refuses a body that isn’t JSON, and takes a write with none', () => {
    expect(write(`/tags/${ID}/`, '{"tags":', 'PUT')).toEqual(
      refused(`Apps can only send JSON to PUT /tags/${ID}/`),
    );
    expect(sent('/tags/', { method: 'POST' })).toBe('');
  });

  it('leaves the rest of a post, page or tag alone, cards and HTML included', () => {
    expect(
      write('/posts/', {
        posts: [
          {
            title: '<b>Hello</b>',
            html: '<script></script>',
            lexical: JSON.stringify({
              root: { type: 'root', children: [{ type: 'html', html: '<script></script>' }] },
            }),
            feature_image_caption: 'By <a href="https://example.com/">Jo</a>',
            status: 'published',
            tags: [{ name: 'News' }],
          },
        ],
      }),
    ).toBeTypeOf('string');
    expect(write('/tags/', { tags: [{ name: 'News', description: '<b>x</b>' }] })).toBe('');
    expect(write('/tags/', '"codeinjection_head"')).toBe('');
  });
});

describe('the include and order of a post, page or newsletter request', () => {
  const included = (path: string, options: Sent = {}) => {
    const search = sent(path, options);
    return typeof search === 'string' ? new URLSearchParams(search).get('include') : search;
  };

  // Ghost's default includes for a post hold its stats.
  // So the bridge names the includes the app has scopes for, in place of Ghost's defaults.
  it('names the includes the app has scopes for when the request names none', () => {
    expect(included('/posts/')).toBe('tags,authors,tiers,newsletter');
    expect(included(`/posts/${ID}/`)).toBe('tags,authors,tiers,newsletter');
    expect(included('/pages/?include=,')).toBe('tags,authors,tiers');
    expect(included('/posts/?include=%20')).toBe('tags,authors,tiers,newsletter');
    expect(included('/posts/?include')).toBe('tags,authors,tiers,newsletter');
    expect(included('/posts/', { approved: new Set(['post:browse']) })).toBe('authors');
    expect(included('/posts/', { approved: new Set([...APPROVED, 'post:read_stats']) })).toBe(
      'tags,authors,email,tiers,newsletter,count.clicks',
    );
    expect(included('/pages/', { approved: new Set([...APPROVED, 'post:read_stats']) })).toBe(
      'tags,authors,tiers,count.signups,count.paid_conversions',
    );
  });

  it('keeps the rest of the query, and puts its own include where the app’s was', () => {
    expect(sent('/posts/?limit=5&include=&filter=tag:news')).toBe(
      '?limit=5&include=tags%2Cauthors%2Ctiers%2Cnewsletter&filter=tag%3Anews',
    );
    expect(sent('/posts/?limit=5')).toBe('?limit=5&include=tags%2Cauthors%2Ctiers%2Cnewsletter');
  });

  // Ghost leaves out its defaults for some values of `fields`, and only on a read.
  // The bridge names the includes on every request, so it doesn't have to copy that rule.
  it('names the includes whatever fields says, on a read and on a write', () => {
    for (const fields of ['id,title', '', 'false', 'true', '%20']) {
      expect(included(`/posts/?fields=${fields}`), fields).toBe('tags,authors,tiers,newsletter');
      expect(included(`/pages/${ID}/?fields=${fields}`), fields).toBe('tags,authors,tiers');
    }
    const body = '{"posts":[{"title":"Hi"}]}';
    expect(included('/posts/?fields=id', { method: 'POST', body })).toBe(
      'tags,authors,tiers,newsletter',
    );
    expect(included(`/pages/${ID}/?fields=id`, { method: 'PUT', body })).toBe('tags,authors,tiers');
  });

  it('sends an include the app named as it wrote it, when the app has its scopes', () => {
    expect(included('/posts/?include=authors')).toBe('authors');
    expect(included('/posts/?include=%20Tags%20,,authors&fields=id')).toBe(' Tags ,,authors');
    expect(included('/newsletters/')).toBeNull();
    expect(included('/newsletters/?include=count.posts')).toBe('count.posts');
  });

  it('refuses an include of a related object the app has no scope for', () => {
    const only = (scope: AppPermissionKey) => ({ approved: new Set<AppPermissionKey>([scope]) });
    expect(included('/posts/?include=tags', only('post:browse'))).toEqual(
      refused("This app wasn't approved for tag:browse, which including tags needs"),
    );
    expect(included('/pages/?include=authors,tiers', only('post:browse'))).toEqual(
      refused("This app wasn't approved for product:browse, which including tiers needs"),
    );
    expect(included(`/posts/${ID}/?include=newsletter`, only('post:read'))).toEqual(
      refused("This app wasn't approved for newsletter:browse, which including newsletter needs"),
    );
    expect(included('/posts/?include=authors,post_revisions', only('post:browse'))).toBe(
      'authors,post_revisions',
    );
  });

  it('refuses a relation apps can’t include', () => {
    expect(included('/posts/?include=authors.roles')).toEqual(
      refused("Apps can't include authors.roles on GET /posts/"),
    );
    expect(included('/posts/?include=counts')).toEqual(
      refused("Apps can't include counts on GET /posts/"),
    );
    expect(included('/pages/?include=tags,post_revisions.author')).toEqual(
      refused("Apps can't include post_revisions.author on GET /pages/"),
    );
  });

  it('refuses a newsletter’s member counts without post:read_stats', () => {
    const stats = { approved: new Set<AppPermissionKey>([...APPROVED, 'post:read_stats']) };
    for (const path of ['/newsletters/', `/newsletters/${ID}/`]) {
      for (const count of ['count.members', 'count.active_members']) {
        expect(included(`${path}?include=count.posts,${count}`), count).toEqual(
          refused(`This app wasn't approved for post:read_stats, which including ${count} needs`),
        );
        expect(included(`${path}?include=count.posts,${count}`, stats), count).toBe(
          `count.posts,${count}`,
        );
      }
    }
  });

  it('refuses an include or order of post stats without post:read_stats', () => {
    const stats = { approved: new Set<AppPermissionKey>([...APPROVED, 'post:read_stats']) };
    for (const include of [
      'email',
      'email.open_rate',
      'count.clicks',
      'COUNT.Signups',
      'sentiment',
    ]) {
      expect(included(`/posts/?include=${include}`), include).toEqual(
        refused(`This app wasn't approved for post:read_stats, which including ${include} needs`),
      );
      expect(included(`/posts/?include=${include}`, stats), include).toBe(include);
    }
    for (const order of ['sentiment desc', 'title asc, count.clicks DESC', 'email.open_rate']) {
      const field = order.includes('count') ? 'count.clicks' : order.split(' ')[0];
      expect(sent(`/posts/?order=${order}`), order).toEqual(
        refused(`This app wasn't approved for post:read_stats, which ordering by ${field} needs`),
      );
      expect(sent(`/posts/?order=${order}`, stats), order).toBeTypeOf('string');
    }
    // Other fields need no scope. Ghost decides which fields it sorts by.
    expect(sent('/posts/?order=published_at desc,title')).toBeTypeOf('string');
    expect(sent('/pages/?order=')).toBeTypeOf('string');
  });

  it('checks a write’s include and order the same way', () => {
    const body = '{"posts":[{"title":"Hi"}]}';
    expect(sent('/posts/?include=sentiment', { method: 'POST', body })).toEqual(
      refused("This app wasn't approved for post:read_stats, which including sentiment needs"),
    );
    expect(sent(`/pages/${ID}/?include=email`, { method: 'PUT', body })).toEqual(
      refused("This app wasn't approved for post:read_stats, which including email needs"),
    );
  });
});
