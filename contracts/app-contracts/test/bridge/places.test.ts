import { describe, expect, expectTypeOf, it } from 'vitest';
import type { z } from 'zod';

import { parsePlace } from '../../src/bridge/exports.ts';
import { PlaceSchema, type Place } from '../../src/bridge/index.ts';

const ID = '5ddc9141c35e7700383b2937';

describe('a place', () => {
  it('keeps the SDK’s standalone Place type aligned with the schema', () => {
    expectTypeOf<z.output<typeof PlaceSchema>>().toEqualTypeOf<Place>();
  });

  it('names a post, a page, a member or the apps list', () => {
    expect(parsePlace({ post: { id: ID } })).toEqual({ post: { id: ID } });
    expect(parsePlace({ page: { id: ID } })).toEqual({ page: { id: ID } });
    expect(parsePlace({ member: { id: ID } })).toEqual({ member: { id: ID } });
    expect(parsePlace({ apps: true })).toEqual({ apps: true });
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
        'Expected a place such as { post: { id } }, { page: { id } }, { member: { id } }, { apps: true }, { app: { id } } or { install: { manifest_url } }',
      );
    }
  });

  it('requires an app ID or a web manifest URL with no extra options', () => {
    for (const place of [
      { app: { id: '../settings' } },
      { app: { id: 'com.example.test', url: '/apps' } },
      { install: { manifest_url: 'javascript:alert(1)' } },
      { install: { manifest_url: 'https://example.com/app', approve: true } },
    ]) {
      expect(PlaceSchema.safeParse(place).success).toBe(false);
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
