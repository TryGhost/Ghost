import { describe, expect, it } from 'vitest';

import { isRoute } from '../src/is-route.ts';

const ID = '5ddc9141c35e7700383b2937';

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
