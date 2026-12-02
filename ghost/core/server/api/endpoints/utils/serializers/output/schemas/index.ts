import { z } from 'zod';
import { postSchema } from './posts';
import type { Reader } from './reader';
import { userSchema } from './users';

export type { Reader } from './reader';
export { UserAccount, UserProfile, userSchema } from './users';

/**
 * Any API response as the reader receives it. Responses hold their resources under a root key
 * named for the resource; this declares the keys that hold users or posts and keeps every other
 * key as the endpoint's serialiser left it.
 */
export function responseSchema(reader: Reader) {
  const users = z.array(userSchema(reader)).optional();
  const posts = z.array(postSchema(reader)).optional();

  return z.looseObject({
    users,
    authors: users,
    posts,
    pages: posts,
    previews: posts,
    email_posts: posts,
  });
}
