import { z } from 'zod';
import { meta } from './api-contracts';
import { emailSchema } from './emails';
import { newsletterSchema } from './newsletters';
import { emailPostSchema, pageSchema, postSchema, previewSchema } from './posts';
import type { Reader } from './reader';
import { siteSchema } from './site';
import { slugSchema } from './slugs';
import { tagSchema } from './tags';
import { tierSchema } from './tiers';
import { userSchema } from './users';

/**
 * Any API response as the reader receives it. Responses hold their resources under a root key
 * named for the resource. An app receives only the keys declared here; other readers also keep
 * every other key as the endpoint's serialiser left it. One schema serves every endpoint, so it
 * stands in until each controller method names its own response contract.
 */
export function responseSchema(reader: Reader) {
  const users = z.array(userSchema(reader)).optional();
  // Keys an app can read that have no record yet, returned as their serialisers leave them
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
    // Each staff endpoint adds its own keys to meta, so only an app's meta has a record so far
    meta: reader.kind === 'app' ? meta.optional() : unrecorded,
  };

  return reader.kind === 'app' ? z.strictObject(shape) : z.looseObject(shape);
}
