import { z } from 'zod';
import { emailSchema } from './emails';
import { newsletterSchema } from './newsletters';
import type { Reader } from './reader';
import { tagSchema } from './tags';
import { postTierSchema } from './tiers';
import { userSchema } from './users';

/**
 * A post or page as the reader receives it. It declares only the fields that hold other resources
 * and keeps every other key as the serialiser left it, as a stand-in until posts get a full schema.
 */
export function postSchema(reader: Reader) {
  const user = userSchema(reader);
  const tag = tagSchema(reader);

  return z.looseObject({
    authors: z.array(user).optional(),
    primary_author: user.nullable().optional(),
    tags: z.array(tag).optional(),
    primary_tag: tag.nullable().optional(),
    tiers: z.array(postTierSchema(reader)).optional(),
    newsletter: newsletterSchema(reader).nullable().optional(),
    email: emailSchema(reader).nullable().optional(),
    post_revisions: z
      .array(z.looseObject({ author: user.omit({ url: true }).optional() }))
      .optional(),
  });
}
