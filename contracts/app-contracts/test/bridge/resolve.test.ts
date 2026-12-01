import { describe, expect, it } from 'vitest';

import { checkAdminApiRequest } from '../../src/bridge/index.ts';
import type { FetchMethod } from '../../src/bridge/rules.ts';
import { APP_PERMISSION_KEYS, type AppPermissionKey } from '../../src/scopes.ts';

const root = new URL('https://site.example/ghost/api/admin/');

// Every scope but the stats one, unless a test says otherwise.
const APPROVED = new Set(APP_PERMISSION_KEYS.filter((name) => name !== 'post:read_stats'));

const check = (
  path: string,
  method: FetchMethod = 'GET',
  apiRoot = root,
  body?: string,
  approved: ReadonlySet<AppPermissionKey> = APPROVED,
) => checkAdminApiRequest({ path, method, body }, apiRoot, approved);

// The URL a path resolves to, or null when it is not an Admin API path. No path these tests
// resolve is one the checks of what the server doesn't check yet refuse, but in tests of them.
function resolved(path: string, apiRoot = root) {
  const result = check(path, 'GET', apiRoot);
  expect(result.problem, path).not.toBe('blocked');
  return result.problem ? null : result.url.href;
}

// Where a path lands within the API, whether apps can reach it or not, or null when it is not
// an Admin API path.
function landsOn(path: string, apiRoot = root) {
  const result = check(path, 'GET', apiRoot);
  return result.problem === 'invalid_path' ? null : result.pathname;
}

describe('checking an Admin API request', () => {
  it('resolves a leading / against the API root, not the origin', () => {
    expect(resolved('/tags/')).toBe('https://site.example/ghost/api/admin/tags/');
    expect(resolved('/tags/?limit=5&page=2')).toBe(
      'https://site.example/ghost/api/admin/tags/?limit=5&page=2',
    );
    expect(landsOn('/')).toBe('/');
    expect(landsOn('/a:b/')).toBe('/a:b/');
  });

  it('returns a new URL, leaving the root alone', () => {
    const result = check('/tags/');
    expect(result.problem).toBeUndefined();
    expect((result as { url: URL }).url).not.toBe(root);
    expect(root.href).toBe('https://site.example/ghost/api/admin/');
  });

  it('names the path within the API', () => {
    expect(check('/tags/?limit=5')).toMatchObject({ pathname: '/tags/' });
    expect(check('/site/')).toMatchObject({ pathname: '/site/' });
  });

  it('works with a root written without its trailing slash, a query or a fragment', () => {
    expect(resolved('/tags/', new URL('https://site.example/ghost/api/admin'))).toBe(
      'https://site.example/ghost/api/admin/tags/',
    );
    expect(resolved('/tags/', new URL('https://site.example/ghost/api/admin/?a=b#c'))).toBe(
      'https://site.example/ghost/api/admin/tags/',
    );
    expect(resolved('/tags/', new URL('https://site.example'))).toBe('https://site.example/tags/');
  });

  it('refuses absolute and protocol-relative URLs', () => {
    for (const path of [
      'https://evil.example/',
      'https://site.example/ghost/api/admin/posts/',
      'HTTPS://site.example/ghost/api/admin/posts/',
      'javascript:alert(1)',
      'data:text/plain,x',
      '//evil.example/ghost/api/admin/posts/',
      '//site.example/ghost/api/admin/posts/',
      '///evil.example/',
    ]) {
      expect(resolved(path), path).toBeNull();
    }
  });

  it('refuses a path that does not start with /', () => {
    for (const path of ['posts/', '', '?limit=5', '#x', '../posts/', ' /posts/']) {
      expect(resolved(path), path).toBeNull();
    }
  });

  it('refuses backslashes, which URL parsers read as /', () => {
    for (const path of ['/\\evil.example/', '\\\\evil.example', '/posts\\..\\..\\', '/posts/\\']) {
      expect(resolved(path), path).toBeNull();
    }
  });

  it('refuses control characters, which URL parsers strip', () => {
    for (const path of ['/\t/evil.example/', '/\n/evil.example', '/posts/\r', '/\u0000']) {
      expect(resolved(path), path).toBeNull();
    }
  });

  it('refuses .. in every spelling that climbs out of the root', () => {
    for (const path of [
      '/..',
      '/../',
      '/../../../',
      '/../content/',
      '/../../admin/posts/',
      '/posts/../../',
      '/%2e%2e/',
      '/%2E%2E/',
      '/.%2e/',
      '/%2e./',
      '/posts/%2e%2e/%2e%2e/content/',
      '/./../',
    ]) {
      expect(resolved(path), path).toBeNull();
    }
  });

  it('refuses a sibling path that only shares the root as a prefix', () => {
    expect(resolved('/../admin2/')).toBeNull();
    expect(resolved('/../admin-evil/posts/')).toBeNull();
  });

  it('allows .. that stays within the root, so the checks read the route where it lands', () => {
    expect(resolved('/posts/%2e%2e/tags/')).toBe('https://site.example/ghost/api/admin/tags/');
    expect(check('/tags/%2e%2e/posts/bulk/', 'PUT')).toEqual({
      problem: 'blocked',
      pathname: '/posts/bulk/',
      detail: "Apps can't use PUT /posts/bulk/",
    });
  });

  // Until Ghost's server refuses an app on every route no scope opens, the bridge does.
  it('refuses a route the app routes don’t list', () => {
    for (const [method, path] of [
      ['GET', '/db/?include=all'],
      ['DELETE', '/posts/?filter=tag:news'],
      ['GET', '/settings/'],
      ['GET', '/users/5ddc9141c35e7700383b2937/token/'],
      ['POST', '/webhooks/'],
      ['POST', '/site/'],
      ['GET', '/no/such/route/'],
    ] as const) {
      const pathname = path.split('?')[0];
      expect(check(path, method), `${method} ${path}`).toEqual({
        problem: 'blocked',
        pathname,
        detail: `Apps can't use ${method} ${pathname}`,
      });
    }
    // A parameter is any one segment, as Ghost's router reads it, so this is sent as the read
    // of a post it would be routed as if no route named it, and the server answers.
    expect(check('/posts/export/').problem).toBeUndefined();
  });

  it('refuses a route whose scope the installation wasn’t approved for', () => {
    const approved = new Set<AppPermissionKey>(['post:browse']);
    expect(check('/posts/', 'GET', root, undefined, approved).problem).toBeUndefined();
    expect(check('/tags/', 'GET', root, undefined, approved)).toEqual({
      problem: 'blocked',
      pathname: '/tags/',
      detail: "This app wasn't approved for tag:browse, which GET /tags/ needs",
    });
    expect(check('/posts/', 'POST', root, '{"posts":[{"title":"Hi"}]}', approved).problem).toBe(
      'blocked',
    );
    const stats = '/stats/posts/5ddc9141c35e7700383b2937/stats/';
    expect(check(stats).problem).toBe('blocked');
    expect(check(stats, 'GET', root, undefined, new Set(['post:read_stats'])).problem).toBe(
      undefined,
    );
    // The site's public details need no scope.
    expect(check('/site/', 'GET', root, undefined, new Set()).problem).toBeUndefined();
    expect(check('/SITE', 'GET', root, undefined, new Set()).problem).toBeUndefined();
  });

  it('reads the route the same whichever way the root is written', () => {
    for (const apiRoot of [
      'https://site.example/ghost/api/admin',
      'https://site.example/ghost/api/admin/',
      'https://site.example/ghost/api/admin/?a=b#c',
      'https://site.example/',
      'https://site.example',
    ]) {
      expect(check('/posts/bulk/', 'PUT', new URL(apiRoot)), apiRoot).toMatchObject({
        problem: 'blocked',
        pathname: '/posts/bulk/',
      });
      expect(check('/posts/', 'GET', new URL(apiRoot)).problem, apiRoot).toBeUndefined();
    }
  });

  it('blocks a path with an empty segment, as the route it reaches can’t be told', () => {
    for (const path of ['/posts//bulk/', '/posts//', '/tags/slug//', '/a//']) {
      expect(check(path, 'PUT'), path).toMatchObject({
        problem: 'blocked',
        detail: expect.stringMatching(/: its path has an empty segment$/),
      });
    }
    expect(check('/tags/').problem).toBeUndefined();
  });

  // A parameter's value is Ghost's to read, and Ghost answers 400 to one it can't decode, so the
  // bridge sends it on rather than judging it.
  it('sends on a path whose parameter has a malformed escape', () => {
    for (const path of ['/tags/slug/%zz/', '/tags/slug/%E0%A4%A/']) {
      const result = check(path);
      expect(result.problem, path).toBeUndefined();
      expect(result.problem === undefined && result.url.pathname, path).toBe(
        `/ghost/api/admin${path}`,
      );
    }
  });

  it('sends the query as the app wrote it', () => {
    for (const written of ['?limit=5&filter=tag:news', '?filter=a+b&limit=all', '?limit=5&&page=2&']) {
      const result = check(`/tags/${written}`);
      expect(result.problem, written).toBeUndefined();
      expect((result as { url: URL }).url.search, written).toBe(written);
    }
  });

  // Ghost reads a repeated parameter as a list
  it('checks every include and order when one repeats', () => {
    expect(check('/posts/?include=tags&include=sentiment').problem).toBe('blocked');
    expect(check('/posts/?order=title&order=sentiment%20desc').problem).toBe('blocked');
  });

  it('runs every check of what the server doesn’t check yet, in order, the first refusal ending it', () => {
    const id = '5ddc9141c35e7700383b2937';
    // `/posts/bulk` is also `/posts/:id`, so a post write's checks come ahead of bulk edit's
    for (const [path, body, detail] of [
      [
        '/posts/bulk/?source=html',
        undefined,
        "Apps can't use the source parameter on PUT /posts/bulk/",
      ],
      [
        '/posts/bulk/',
        '{"bulk":{"mobiledoc":"{}"}}',
        "Apps can't send mobiledoc to PUT /posts/bulk/",
      ],
      [
        '/posts/bulk/?include=sentiment',
        undefined,
        "This app wasn't approved for post:read_stats, which including sentiment needs",
      ],
      ['/posts/bulk/', undefined, "Apps can't use PUT /posts/bulk/"],
    ] as const) {
      expect(check(path, 'PUT', root, body), path).toMatchObject({ problem: 'blocked', detail });
    }

    // A check that passes the request on may rewrite its query for the next, and for the server
    const sent = check(`/posts/${id}/?formats=lexical`, 'PUT', root, '{"posts":[{}]}');
    expect(sent).toMatchObject({ pathname: `/posts/${id}/` });
    expect((sent as { url: URL }).url.search).toBe(
      '?formats=lexical&include=tags%2Cauthors%2Ctiers%2Cnewsletter',
    );
  });

  it('leaves a request alone on a route no check applies to, whatever it carries', () => {
    const id = '5ddc9141c35e7700383b2937';
    for (const [path, method, body] of [
      [`/posts/${id}/?newsletter=weekly&include=sentiment`, 'DELETE', 'not json'],
      ['/tags/?include=count.posts&order=sentiment', 'GET', undefined],
    ] as const) {
      const result = check(path, method, root, body);
      expect(result.problem, path).toBeUndefined();
      expect((result as { url: URL }).url.search, path).toBe(`?${path.split('?')[1]}`);
    }
  });

  it('refuses escaped separators, which a later reader may decode', () => {
    for (const path of [
      '/..%2f..%2fcontent',
      '/posts%2F..%2F..%2F',
      '/..%5c..%5ccontent',
      '/posts/%5C',
    ]) {
      expect(resolved(path), path).toBeNull();
    }
  });

  it('refuses a path that is too long', () => {
    expect(landsOn(`/${'a'.repeat(2047)}`)).not.toBeNull();
    expect(landsOn(`/${'a'.repeat(2048)}`)).toBeNull();
  });

  it('refuses a path that is not text', () => {
    expect(resolved(42 as unknown as string)).toBeNull();
    expect(resolved(null as unknown as string)).toBeNull();
  });

  it('never resolves to another origin', () => {
    for (const path of ['/@evil.example/', '/:443@evil.example/', '/%40evil.example']) {
      expect(landsOn(path), path).toBe(path);
    }
    for (const path of ['/tags/?filter=@evil.example', '/tags/#@evil.example']) {
      expect(new URL(resolved(path)!).origin, path).toBe('https://site.example');
    }
  });
});
