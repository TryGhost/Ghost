import { z } from 'zod';
import type { Reader } from './reader';
import { withScopes } from './scope-groups';
import { postTierGroups } from './tiers';
import { userSchema } from './users';

/**
 * A post or page as the reader receives it. It declares only the fields that hold users or tiers
 * and keeps every other key as the serialiser left it, as a stand-in until posts get records.
 */
export function postSchema(reader: Reader) {
  const user = userSchema(reader);

  return z.looseObject({
    authors: z.array(user).optional(),
    primary_author: user.nullable().optional(),
    tiers: z.array(withScopes(reader, postTierGroups(reader))).optional(),
    post_revisions: z
      .array(z.looseObject({ author: user.omit({ url: true }).optional() }))
      .optional(),
  });
}
