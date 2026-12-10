import { describe, expect, it } from 'vitest';

import { APP_ROUTES, SLOT_APP_ROUTES, UNSCOPED_APP_ROUTES, isRoute } from '../src/app-routes.ts';
import { APP_SLOTS } from '../src/slots.ts';
import { FETCH_METHODS } from '../src/bridge/rules.ts';
import { APP_PERMISSION_KEYS } from '../src/scopes.ts';

const ROUTES: Record<string, readonly string[]> = APP_ROUTES;
const SLOT_ROUTES: Record<string, readonly string[]> = SLOT_APP_ROUTES;
const EVERY_ROUTE = [
  ...Object.values(ROUTES).flat(),
  ...UNSCOPED_APP_ROUTES,
  ...Object.values(SLOT_ROUTES).flat(),
];

const ID = '5ddc9141c35e7700383b2937';

// A test in Ghost compares the lists with the routes Ghost's server mounts. These tests check
// the lists' shape.
describe('APP_ROUTES', () => {
  it('has an entry for every scope in the registry, and no other', () => {
    expect(Object.keys(ROUTES).sort()).toEqual([...APP_PERMISSION_KEYS].sort());
  });

  it('writes each route as a method and a lowercase path', () => {
    for (const route of EVERY_ROUTE) {
      const [method, path] = route.split(' ');
      expect(FETCH_METHODS, route).toContain(method);
      expect(path, route).toMatch(/^(?:\/(?:[a-z_-]+|:[a-z]+))+$/);
    }
  });

  it('has an entry for every slot, and no other', () => {
    expect(Object.keys(SLOT_ROUTES).sort()).toEqual([...APP_SLOTS].sort());
  });

  it('lists each route once, under one scope, one slot or none', () => {
    expect(new Set(EVERY_ROUTE).size).toBe(EVERY_ROUTE.length);
  });
});

describe('isRoute()', () => {
  const get = (pathname: string) => ({ method: 'GET', pathname });

  it('matches the method exactly', () => {
    expect(isRoute(get('/posts/'), 'GET /posts')).toBe(true);
    expect(isRoute({ method: 'POST', pathname: '/posts/' }, 'GET /posts')).toBe(false);
    expect(isRoute({ method: 'HEAD', pathname: '/posts/' }, 'GET /posts')).toBe(false);
    expect(isRoute({ method: 'get', pathname: '/posts/' }, 'GET /posts')).toBe(false);
  });

  it('matches any of the given routes', () => {
    expect(isRoute(get('/tags/'), 'GET /posts', 'GET /tags')).toBe(true);
    expect(isRoute(get('/tags/'))).toBe(false);
  });

  it('matches an :id only to a Ghost object id', () => {
    expect(isRoute(get(`/posts/${ID}/`), 'GET /posts/:id')).toBe(true);
    for (const segment of ['export', 'bulk', ID.toUpperCase(), ID.slice(1), `${ID}0`, '']) {
      expect(isRoute(get(`/posts/${segment}/`), 'GET /posts/:id'), segment).toBe(false);
    }
  });

  it('matches any other parameter to one segment that isn’t empty', () => {
    expect(isRoute(get('/posts/slug/My-Slug/'), 'GET /posts/slug/:slug')).toBe(true);
    expect(isRoute(get('/posts/slug//'), 'GET /posts/slug/:slug')).toBe(false);
    expect(isRoute(get('/posts/slug/a/b/'), 'GET /posts/slug/:slug')).toBe(false);
  });

  it('matches fixed segments in any case', () => {
    expect(isRoute(get('/POSTS/Slug/welcome/'), 'GET /posts/slug/:slug')).toBe(true);
  });

  it('matches with or without one trailing slash', () => {
    expect(isRoute(get('/posts'), 'GET /posts')).toBe(true);
    expect(isRoute(get('/posts/'), 'GET /posts')).toBe(true);
    expect(isRoute(get('/posts//'), 'GET /posts')).toBe(false);
    expect(isRoute(get('//posts/'), 'GET /posts')).toBe(false);
  });

  it('matches the path as it arrives, without percent-decoding', () => {
    expect(isRoute(get('/p%6fsts/'), 'GET /posts')).toBe(false);
    expect(isRoute(get(`/posts/%35${ID.slice(1)}/`), 'GET /posts/:id')).toBe(false);
    expect(isRoute(get('/posts/slug/caf%C3%A9/'), 'GET /posts/slug/:slug')).toBe(true);
  });

  it('matches only a path that starts with a slash', () => {
    expect(isRoute(get('posts/'), 'GET /posts')).toBe(false);
    expect(isRoute(get(''), 'GET /posts')).toBe(false);
  });
});
