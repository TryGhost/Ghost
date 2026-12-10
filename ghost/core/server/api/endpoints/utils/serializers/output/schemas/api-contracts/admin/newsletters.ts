import { z } from 'zod';
import * as contentNewsletters from '../content/newsletters';
import { browseResponse, resourceResponse } from '../response';

export const INCLUDES = ['count.posts', 'count.members', 'count.active_members'] as const;

const count = z.number().int().nonnegative();

/** A newsletter as the Admin API returns it: the Content API's newsletter and its design. */
export const record = contentNewsletters.record.extend({
  feedback_enabled: z.boolean(),
  sender_name: z.string().nullable(),
  sender_reply_to: z.string(),
  status: z.enum(['active', 'archived']),
  header_image: z.string().nullable(),
  show_header_icon: z.boolean(),
  show_header_title: z.boolean(),
  show_excerpt: z.boolean(),
  title_font_category: z.enum(['serif', 'sans_serif', 'mono']),
  title_alignment: z.enum(['center', 'left']),
  show_feature_image: z.boolean(),
  body_font_category: z.enum(['serif', 'sans_serif', 'mono']),
  footer_content: z.string().nullable(),
  show_badge: z.boolean(),
  show_header_name: z.boolean(),
  show_post_title_section: z.boolean(),
  show_comment_cta: z.boolean(),
  show_subscription_details: z.boolean(),
  show_latest_posts: z.boolean(),
  show_share_button: z.boolean(),
  background_color: z.string(),
  post_title_color: z.string().nullable(),
  button_corners: z.enum(['square', 'rounded', 'pill']),
  button_style: z.enum(['fill', 'outline']),
  title_font_weight: z.enum(['normal', 'medium', 'semibold', 'bold']),
  link_style: z.enum(['underline', 'regular', 'bold']),
  image_corners: z.enum(['square', 'rounded']),
  header_background_color: z.string(),
  section_title_color: z.string().nullable(),
  divider_color: z.string().nullable(),
  button_color: z.string().nullable(),
  link_color: z.string().nullable(),
  layout: z.enum(['flat', 'card']),
  card_color: z.string().nullable(),
  card_corners: z.enum(['square', 'rounded']),
  content_width: z.enum(['wide', 'medium', 'narrow']),
  line_spacing: z.enum(['tight', 'default', 'loose']),
  divider_style: z.enum(['thin', 'dots', 'short']),
  show_byline: z.boolean(),
  show_view_in_browser: z.boolean(),
});

/** How many members a newsletter has, and how many of them are active. */
export const memberCounts = z.strictObject({ members: count, active_members: count });

/** The newsletter record returned for the given `include`, with a count for each count asked for. */
export const recordFor = (include: readonly string[]) => {
  const counts = include.filter((name) => name.startsWith('count.'));

  return record.extend({
    ...(counts.length && {
      count: z.strictObject({
        ...(counts.includes('count.posts') && { posts: count }),
        ...(counts.includes('count.members') && { members: memberCounts.shape.members }),
        ...(counts.includes('count.active_members') && {
          active_members: memberCounts.shape.active_members,
        }),
      }),
    }),
  });
};

/** What a write did beyond saving the newsletter: members opted in, and emails sent to verify. */
export const writeMeta = z.strictObject({
  opted_in_member_count: count.optional(),
  sent_email_verification: z.array(z.string()).optional(),
  email_verified: z.string().optional(),
});

const written = <Item extends z.ZodType>(item: Item) =>
  resourceResponse('newsletters', item).extend({ meta: writeMeta.optional() });

const responsesOf = <Item extends z.ZodType>(item: Item) => ({
  browse: browseResponse('newsletters', item),
  read: resourceResponse('newsletters', item),
  add: written(item),
  edit: written(item),
  verifyPropertyUpdate: written(item),
});

export const responses = responsesOf(record);

/** The response schemas for a request's parsed options. */
export const responsesFor = (request: { include?: readonly string[] }) =>
  responsesOf(recordFor(request.include ?? []));

export type AdminNewsletterRecord = z.output<typeof record>;
export type AdminNewslettersBrowseResponse = z.output<typeof responses.browse>;
/** The body of a `read` response. */
export type AdminNewsletterResponse = z.output<typeof responses.read>;
