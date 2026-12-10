import { z } from 'zod';
import { id } from '../response';

/**
 * A link in a post's email, with the number of members who clicked it. `from` is the address on
 * the site that the email links to, which redirects to `to`. A click made before the link was
 * last edited isn't counted.
 */
export const record = z.strictObject({
  post_id: id,
  link: z.strictObject({
    link_id: id,
    from: z.string(),
    to: z.string(),
    edited: z.boolean(),
  }),
  count: z.strictObject({ clicks: z.number().int().nonnegative() }),
});

export const responses = {
  browsePost: z.strictObject({ links: z.array(record) }),
};

export type LinkRecord = z.output<typeof record>;
export type PostLinksResponse = z.output<typeof responses.browsePost>;
