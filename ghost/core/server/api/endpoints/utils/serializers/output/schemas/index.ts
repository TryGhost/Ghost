import { z } from 'zod';
import { meta } from './api-contracts';
import { marketplaceInstallations } from './api-contracts/admin';
import { emailSchema } from './emails';
import { newsletterSchema } from './newsletters';
import { postSchema } from './posts';
import { enforcedForScoped, isScoped, type Reader } from './reader';
import { tagSchema } from './tags';
import { tierSchema } from './tiers';
import { userSchema } from './users';

/**
 * Any API response as the reader receives it. Responses hold their resources under a root key
 * named for the resource. A reader with a scope list receives only the keys declared here; a
 * reader with unlimited scopes also keeps every other key as the endpoint's serialiser left it. One schema serves every endpoint, so it
 * stands in until each controller method names its own response contract.
 */
export function responseSchema(reader: Reader) {
  const users = z.array(userSchema(reader)).optional();
  const posts = z.array(postSchema(reader)).optional();
  // Keys a scoped reader can read that have no record yet, returned as their serialisers leave them
  const unrecorded = z.unknown().optional();

  const shape = {
    users,
    authors: users,
    tags: z.array(tagSchema(reader)).optional(),
    posts,
    pages: posts,
    previews: posts,
    email_posts: posts,
    tiers: z.array(tierSchema(reader)).optional(),
    newsletters: z.array(newsletterSchema(reader)).optional(),
    emails: z.array(emailSchema(reader)).optional(),
    slugs: unrecorded,
    site: unrecorded,
    stats: unrecorded,
    // The marketplace's view of installed apps, which only the app filling its slot can read
    installations: z.array(enforcedForScoped(reader, marketplaceInstallations.record)).optional(),
    // Each staff endpoint adds its own keys to meta, so only a scoped reader's meta has a record
    meta: isScoped(reader) ? meta.optional() : unrecorded,
  };

  return isScoped(reader) ? z.strictObject(shape) : z.looseObject(shape);
}
