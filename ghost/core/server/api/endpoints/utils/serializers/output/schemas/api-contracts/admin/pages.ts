import { z } from 'zod';
import * as contentPages from '../content/pages';
import { browseResponse, resourceResponse } from '../response';
import * as posts from './posts';

export const INCLUDES = [
  'tags',
  'authors',
  'authors.roles',
  'tiers',
  'count.signups',
  'count.paid_conversions',
  'post_revisions',
  'post_revisions.author',
] as const;

/** The includes Ghost applies to a request that has no `include`. */
export const DEFAULT_INCLUDES = [
  'tags',
  'authors',
  'authors.roles',
  'tiers',
  'count.signups',
  'count.paid_conversions',
] as const;

export const FORMATS = posts.FORMATS;

/** The Admin API page. A page is never sent as an email, so it has no email fields. */
export const record = posts.record
  .omit({ email_subject: true, email_segment: true, email_only: true })
  .extend(contentPages.record.pick({ show_title_and_feature_image: true }).shape);

/** The page record returned for the given `include`. */
export const recordFor = (include: readonly string[]) =>
  record.extend(posts.includedFields(include));

const responsesOf = <Item extends z.ZodType>(item: Item) => ({
  browse: browseResponse('pages', item),
  read: resourceResponse('pages', item),
  add: resourceResponse('pages', item),
  edit: resourceResponse('pages', item),
  copy: resourceResponse('pages', item),
});

export const responses = responsesOf(recordFor(DEFAULT_INCLUDES));

/** The response schemas for a request's parsed options. */
export const responsesFor = (request: { include?: readonly string[] }) =>
  responsesOf(recordFor(request.include ?? DEFAULT_INCLUDES));

export type AdminPageRecord = z.output<typeof record>;
export type AdminPagesBrowseResponse = z.output<typeof responses.browse>;
/** The body of a `read`, `add`, `edit` or `copy` response. */
export type AdminPageResponse = z.output<typeof responses.read>;
