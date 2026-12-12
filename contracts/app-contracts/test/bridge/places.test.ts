import { describe, expect, expectTypeOf, it } from 'vitest';
import type { z } from 'zod';

import { PlaceSchema, type Place } from '../../src/bridge/index.ts';

const ID = '5ddc9141c35e7700383b2937';

describe('a place', () => {
  it('parses to the Place type, which is written out without zod', () => {
    expectTypeOf<z.output<typeof PlaceSchema>>().toEqualTypeOf<Place>();
  });

  it('names a post, a page, a member or the apps list', () => {
    expect(PlaceSchema.parse({ post: { id: ID } })).toEqual({ post: { id: ID } });
    expect(PlaceSchema.parse({ page: { id: ID } })).toEqual({ page: { id: ID } });
    expect(PlaceSchema.parse({ member: { id: ID } })).toEqual({ member: { id: ID } });
    expect(PlaceSchema.parse({ apps: true })).toEqual({ apps: true });
  });

  it('names an app to install by its manifest URL', () => {
    const place = { install: { manifest_url: 'https://app.example.com/manifest.json' } };
    expect(PlaceSchema.parse(place)).toEqual(place);
    for (const url of ['javascript:alert(1)', 'manifest.json', 'ftp://app.example.com/']) {
      expect(PlaceSchema.safeParse({ install: { manifest_url: url } }).success).toBe(false);
    }
    expect(
      PlaceSchema.safeParse({ install: { manifest_url: 'https://app.example.com/', digest: 'x' } })
        .success,
    ).toBe(false);
  });

  it('refuses a place Admin does not know, or a path or URL in its place', () => {
    for (const place of [
      { settings: true },
      { url: 'https://evil.example/' },
      { path: '/settings/' },
      '/posts/',
      null,
      { apps: false },
    ]) {
      expect(PlaceSchema.safeParse(place).error?.issues[0]?.message).toBe(
        'Expected a place such as { post: { id } }, { page: { id } }, { member: { id } } or { apps: true }',
      );
    }
  });

  it('refuses an object naming more than one place', () => {
    expect(PlaceSchema.safeParse({ post: { id: ID }, apps: true }).success).toBe(false);
    expect(PlaceSchema.safeParse({ post: { id: ID }, page: { id: ID } }).success).toBe(false);
    expect(PlaceSchema.safeParse({ post: { id: ID, slug: 'x' } }).success).toBe(false);
  });

  it('only takes ObjectIds', () => {
    for (const id of [
      '1',
      ID.toUpperCase(),
      `${ID}0`,
      '../settings',
      'zzzzzzzzzzzzzzzzzzzzzzzz',
      42,
    ]) {
      expect(PlaceSchema.safeParse({ post: { id } }).success).toBe(false);
      expect(PlaceSchema.safeParse({ page: { id } }).success).toBe(false);
      expect(PlaceSchema.safeParse({ member: { id } }).success).toBe(false);
    }
  });
});
