import { z } from 'zod';
import { emailSchema } from './emails';
import { newsletterSchema } from './newsletters';
import { postSchema } from './posts';
import type { Reader } from './reader';
import { tagSchema } from './tags';
import { tierSchema } from './tiers';
import { userSchema } from './users';

/**
 * Any API response as the reader receives it. Responses hold their resources under a root key
 * named for the resource; this declares the keys that hold resources with a record, or posts, and
 * keeps every other key as the endpoint's serialiser left it.
 */
export function responseSchema(reader: Reader) {
  const users = z.array(userSchema(reader)).optional();
  const posts = z.array(postSchema(reader)).optional();

  return z.looseObject({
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
  });
}
