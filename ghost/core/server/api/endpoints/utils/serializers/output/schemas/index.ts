import { z } from 'zod';
import { postSchema } from './posts';
import type { Reader } from './reader';
import { tagSchema } from './tags';
import { userSchema } from './users';

/**
 * Any API response as the reader receives it. Responses hold their resources under a root key
 * named for the resource; this declares the keys that hold users, tags or posts and keeps every
 * other key as the endpoint's serialiser left it.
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
  });
}
