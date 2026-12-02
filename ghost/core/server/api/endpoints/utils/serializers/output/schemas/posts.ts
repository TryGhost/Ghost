import { z } from 'zod';
import type { Reader } from './reader';
import { userSchema } from './users';

/**
 * A post or page as the reader receives it. It declares only the fields that hold users and keeps
 * every other key as the serialiser left it, as a stand-in until posts get a full schema.
 */
export function postSchema(reader: Reader) {
  const user = userSchema(reader);

  return z.looseObject({
    authors: z.array(user).optional(),
    primary_author: user.nullable().optional(),
    post_revisions: z
      .array(z.looseObject({ author: user.omit({ url: true }).optional() }))
      .optional(),
  });
}
