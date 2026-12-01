import { describe, expect, it } from 'vitest';

import { APP_ROUTES, scopesOpening } from '../../src/bridge/app-routes.ts';
import { FETCH_METHODS } from '../../src/bridge/rules.ts';
import { APP_PERMISSION_KEYS } from '../../src/scopes.ts';

const ID = '5ddc9141c35e7700383b2937';

const ROUTES: Record<string, readonly string[]> = APP_ROUTES;

// That these are the routes Ghost's server opens under each scope is a test in Ghost.
describe('the routes each scope opens to an app', () => {
  it('lists every scope in the registry, and no other', () => {
    expect(Object.keys(ROUTES).sort()).toEqual([...APP_PERMISSION_KEYS].sort());
  });

  it('writes each route as a method and a path, as Ghost’s router mounts them, once', () => {
    const routes = Object.values(ROUTES).flat();
    for (const route of routes) {
      const [method, path] = route.split(' ');
      expect(FETCH_METHODS, route).toContain(method);
      expect(path, route).toMatch(/^(?:\/(?:[a-z_-]+|:[a-z]+))+$/);
    }
    expect(new Set(routes).size).toBe(routes.length);
  });
});

describe('finding the scopes a request needs', () => {
  it('names the scope a route is listed under, for its method only', () => {
    expect(scopesOpening('/posts/', 'GET')).toEqual(['post:browse']);
    expect(scopesOpening('/posts/', 'POST')).toEqual(['post:add']);
    expect(scopesOpening(`/Pages/${ID}`, 'PUT')).toEqual(['post:edit']);
    expect(scopesOpening(`/stats/posts/${ID}/stats/`, 'GET')).toEqual(['post:read_stats']);
    expect(scopesOpening('/search-index/users/', 'GET')).toEqual(['user:browse']);
  });

  it('names each scope once when a path matches more than one route', () => {
    expect(scopesOpening('/posts/bulk/', 'PUT')).toEqual(['post:edit']);
  });

  it('names none for a route that isn’t listed', () => {
    for (const [method, path] of [
      ['GET', '/db/'],
      ['DELETE', '/posts/'],
      ['GET', '/site/'],
      ['GET', `/posts/${ID}/copy/`],
      ['GET', '/'],
    ] as const) {
      expect(scopesOpening(path, method), `${method} ${path}`).toEqual([]);
    }
  });
});
