import { z } from 'zod';
import { meta } from './api-contracts';
import { posts as adminPosts } from './api-contracts/admin';
import { emailSchema } from './emails';
import { newsletterSchema } from './newsletters';
import { emailPostSchema, pageSchema, postSchema, previewSchema } from './posts';
import { isScoped, type Reader } from './reader';
import { siteSchema } from './site';
import { slugSchema } from './slugs';
import { tagSchema } from './tags';
import { tierSchema } from './tiers';
import { userSchema } from './users';

/**
 * The schema every API response is stripped to. A response has its resources under a root key
 * named after the resource, such as `posts`. A scoped reader receives only the root keys declared
 * here. An unlimited reader also receives every other root key unchanged. This one schema covers
 * every endpoint until each controller method declares its own response contract.
 */
export function responseSchema(reader: Reader) {
  const users = z.array(userSchema(reader)).optional();
  // Declared without a record, so the key is returned unchanged. Use it for a scoped reader only
  // when that reader may receive the whole value.
  const unrecorded = z.unknown().optional();

  const shape = {
    users,
    authors: users,
    tags: z.array(tagSchema(reader)).optional(),
    posts: z.array(postSchema(reader)).optional(),
    pages: z.array(pageSchema(reader)).optional(),
    previews: z.array(previewSchema(reader)).optional(),
    email_posts: z.array(emailPostSchema(reader)).optional(),
    tiers: z.array(tierSchema(reader)).optional(),
    newsletters: z.array(newsletterSchema(reader)).optional(),
    emails: z.array(emailSchema(reader)).optional(),
    slugs: z.array(slugSchema(reader)).optional(),
    site: siteSchema(reader).optional(),
    stats: unrecorded,
    // A bulk edit's failed rows and errors have no record, so a scoped reader gets its counts alone
    bulk: isScoped(reader) ? adminPosts.bulkEditRecord.optional() : unrecorded,
    // Each staff endpoint adds its own keys to `meta`, so `meta` has a record only for a scoped
    // reader
    meta: isScoped(reader) ? meta.optional() : unrecorded,
  };

  return isScoped(reader) ? z.strictObject(shape) : z.looseObject(shape);
}
