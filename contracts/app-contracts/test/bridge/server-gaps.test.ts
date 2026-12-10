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
  approved?: ReadonlySet<AppPermissionKey>;
}

/** The query the bridge sends for a request, or why a check refused it. */
function sent(path: string, { method = 'GET', approved = APPROVED }: Sent = {}) {
  const result = checkAdminApiRequest({ path, method }, root, approved);
  if (result.problem === 'blocked') {
    return { refused: result.detail };
  }
  expect(result.problem, path).toBeUndefined();
  return (result as { url: URL }).url.search;
}

const refused = (detail: string) => ({ refused: detail });

// A check uses isRoute() to tell which route a request is for, as Ghost's server does.
// The tests of isRoute() are in app-routes.test.ts.
describe('matching a request to a route', () => {
  const sortedByStats = (method: FetchMethod, path: string) =>
    sent(`${path}?order=sentiment%20desc`, { method });

  it('matches fixed segments in any case, with or without a trailing slash', () => {
    for (const path of ['/posts', '/posts/', '/POSTS/', '/Pages']) {
      expect(sortedByStats('GET', path), path).toMatchObject({ refused: expect.any(String) });
    }
  });

  // Ghost sorts only a list, so the check reads `order` only on the routes that list
  it('sends a request for any other route unchanged, for Ghost to answer', () => {
    for (const [method, path] of [
      ['GET', `/posts/${ID}/`],
      ['GET', '/posts/slug/welcome/'],
      ['PUT', `/posts/${ID}/`],
      ['POST', '/posts/'],
      ['GET', '/tags/'],
      ['GET', '/newsletters/'],
    ] as const) {
      expect(sortedByStats(method, path), `${method} ${path}`).toBe('?order=sentiment%20desc');
    }
  });
});

describe('the order of a list of posts or pages', () => {
  const stats = { approved: new Set<AppPermissionKey>([...APPROVED, 'post:read_stats']) };

  it('refuses a sort by post stats without post:read_stats', () => {
    for (const [order, field] of [
      ['sentiment%20desc', 'sentiment'],
      ['title%20asc,%20count.clicks%20DESC', 'count.clicks'],
      ['Email.open_rate', 'Email.open_rate'],
    ] as const) {
      for (const path of ['/posts/', '/pages/']) {
        expect(sent(`${path}?order=${order}`), order).toEqual(
          refused(`This app wasn't approved for post:read_stats, which ordering by ${field} needs`),
        );
        expect(sent(`${path}?order=${order}`, stats), order).toBe(`?order=${order}`);
      }
    }
  });

  // Ghost reads a repeated parameter as a list, so the check reads each value.
  it('reads every order when the parameter repeats', () => {
    expect(sent('/posts/?order=title&order=sentiment%20desc')).toEqual(
      refused("This app wasn't approved for post:read_stats, which ordering by sentiment needs"),
    );
  });

  // Ghost decides which fields it sorts by.
  it('sends a sort by any other field', () => {
    for (const query of ['?order=published_at%20desc,title', '?order=', '?order=sentimental']) {
      expect(sent(`/posts/${query}`), query).toBe(query);
    }
  });
});

// Ghost's server holds each response to the app's scopes, so the bridge doesn't read `include`.
describe('the include of a request', () => {
  it('is sent as the app wrote it, whatever scopes the app has', () => {
    const none = { approved: new Set<AppPermissionKey>() };
    for (const [path, method] of [
      ['/posts/?include=count.clicks,sentiment', 'GET'],
      ['/posts/?include=authors.roles&include=email.open_rate', 'GET'],
      [`/pages/${ID}/?include=%20Tags%20,,post_revisions.author&fields=id`, 'GET'],
      ['/posts/?include=sentiment', 'POST'],
      [`/pages/${ID}/?include=count.signups`, 'PUT'],
      ['/newsletters/?include=count.members,count.active_members', 'GET'],
    ] as const) {
      expect(sent(path, { method, ...none }), path).toBe(`?${path.split('?')[1]}`);
    }
  });

  it('is left out when the app names none, so Ghost applies its defaults', () => {
    for (const [path, method] of [
      ['/posts/', 'GET'],
      [`/posts/${ID}/?fields=id,title`, 'GET'],
      ['/pages/?limit=5&include=&filter=tag:news', 'GET'],
      ['/posts/?fields=id', 'POST'],
      [`/pages/${ID}/?formats=lexical`, 'PUT'],
    ] as const) {
      expect(sent(path, { method }), path).toBe(path.includes('?') ? `?${path.split('?')[1]}` : '');
    }
  });
});
