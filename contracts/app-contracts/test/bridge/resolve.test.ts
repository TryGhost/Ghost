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

// The URL a path resolves to, or null when it is not an Admin API path.
// It fails the test when a check in server-gaps.ts refuses the path, so use it only for paths
// no check applies to.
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
    expect(check('/')).toMatchObject({ pathname: '/' });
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

  it('allows a .. that stays within the root, and checks the route it lands on', () => {
    expect(resolved('/posts/%2e%2e/tags/')).toBe('https://site.example/ghost/api/admin/tags/');
    expect(check('/tags/%2e%2e/posts/?source=html', 'POST')).toEqual({
      problem: 'blocked',
      pathname: '/posts/',
      detail: "Apps can't use the source parameter on POST /posts/",
    });
  });

  // Ghost's server decides which routes an app can call, so the bridge doesn't check the route.
  it('sends any path within the API', () => {
    for (const [method, path] of [
      ['GET', '/db/?include=all'],
      ['DELETE', '/posts/?filter=tag:news'],
      ['GET', '/settings/'],
      ['GET', '/users/5ddc9141c35e7700383b2937/token/'],
      ['POST', '/webhooks/'],
      ['GET', '/site/'],
      ['GET', '/posts/export/'],
      ['GET', '/stats/posts/5ddc9141c35e7700383b2937/stats/'],
      ['GET', '/no/such/route/'],
    ] as const) {
      expect(check(path, method).problem, `${method} ${path}`).toBeUndefined();
    }
  });

  // Ghost's server checks the scope a route needs, so the bridge doesn't.
  it('sends a request for a route whose scope the app wasn’t approved for', () => {
    const none = new Set<AppPermissionKey>();
    expect(check('/tags/', 'GET', root, undefined, none).problem).toBeUndefined();
    expect(check('/posts/', 'POST', root, '{"posts":[{"title":"Hi"}]}', none).problem).toBe(
      undefined,
    );
    expect(check('/site/', 'GET', root, undefined, none).problem).toBeUndefined();
    expect(check('/SITE', 'GET', root, undefined, none).problem).toBeUndefined();
  });

  it('reads the route the same whichever way the root is written', () => {
    for (const apiRoot of [
      'https://site.example/ghost/api/admin',
      'https://site.example/ghost/api/admin/',
      'https://site.example/ghost/api/admin/?a=b#c',
      'https://site.example/',
      'https://site.example',
    ]) {
      expect(check('/posts/?source=html', 'POST', new URL(apiRoot)), apiRoot).toMatchObject({
        problem: 'blocked',
        pathname: '/posts/',
      });
      expect(check('/posts/', 'GET', new URL(apiRoot)).problem, apiRoot).toBeUndefined();
    }
  });

  // Ghost answers 400 to a parameter it can't decode, so the bridge leaves that to Ghost.
  it('sends a path whose parameter has a malformed escape', () => {
    for (const path of ['/tags/slug/%zz/', '/tags/slug/%E0%A4%A/']) {
      const result = check(path);
      expect(result.problem, path).toBeUndefined();
      expect(result.problem === undefined && result.url.pathname, path).toBe(
        `/ghost/api/admin${path}`,
      );
    }
  });

  it('sends the query as the app wrote it', () => {
    for (const written of [
      '?limit=5&filter=tag:news',
      '?filter=a+b&limit=all',
      '?limit=5&&page=2&',
    ]) {
      const result = check(`/tags/${written}`);
      expect(result.problem, written).toBeUndefined();
      expect((result as { url: URL }).url.search, written).toBe(written);
    }
  });

  // Ghost reads a repeated parameter as a list, so the bridge checks each value.
  it('checks every include and order when one repeats', () => {
    expect(check('/posts/?include=tags&include=sentiment').problem).toBe('blocked');
    expect(check('/posts/?order=title&order=sentiment%20desc').problem).toBe('blocked');
  });

  it('runs the checks in server-gaps.ts in order, and stops at the first refusal', () => {
    const id = '5ddc9141c35e7700383b2937';
    const mobiledoc = '{"posts":[{"mobiledoc":"{}"}]}';
    for (const [path, body, detail] of [
      [
        `/posts/${id}/?source=html&include=sentiment`,
        mobiledoc,
        `Apps can't use the source parameter on PUT /posts/${id}/`,
      ],
      [
        `/posts/${id}/?include=sentiment`,
        mobiledoc,
        `Apps can't send mobiledoc to PUT /posts/${id}/`,
      ],
      [
        `/posts/${id}/?include=sentiment`,
        undefined,
        "This app wasn't approved for post:read_stats, which including sentiment needs",
      ],
    ] as const) {
      expect(check(path, 'PUT', root, body), path).toMatchObject({ problem: 'blocked', detail });
    }

    // A check that lets a request through can set its include, which the URL then carries
    const sent = check(`/posts/${id}/?formats=lexical`, 'PUT', root, '{"posts":[{}]}');
    expect(sent).toMatchObject({ pathname: `/posts/${id}/` });
    expect((sent as { url: URL }).url.search).toBe(
      '?formats=lexical&include=tags%2Cauthors%2Cemail%2Ctiers%2Cnewsletter',
    );
  });

  it('sends a request unchanged on a route no check applies to', () => {
    const id = '5ddc9141c35e7700383b2937';
    for (const [path, method, body] of [
      [`/posts/${id}/?newsletter=weekly&include=sentiment`, 'DELETE', 'not json'],
      ['/tags/?include=count.posts&order=sentiment', 'GET', undefined],
      ['/settings/?source=html', 'PUT', '{"codeinjection_head":""}'],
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
