import { z } from 'zod';
import { browseResponse, resourceResponse } from '../response';
import * as posts from './posts';

export const INCLUDES = ['authors', 'tags', 'tiers'] as const;

export const FORMATS = posts.FORMATS;

/** The Content API page. A page is never sent as an email, so it has no `email_subject`. */
export const record = posts.record
  .omit({ email_subject: true })
  .extend({ show_title_and_feature_image: z.boolean() });

/** The page record returned for the given `include`. */
export const recordFor = (include: readonly string[]) =>
  record.extend(posts.includedFields(include));

const responsesOf = <Item extends z.ZodType>(item: Item) => ({
  browse: browseResponse('pages', item),
  read: resourceResponse('pages', item),
});

export const responses = responsesOf(record);

/** The response schemas for a request's parsed options. */
export const responsesFor = (request: { include?: readonly string[] }) =>
  responsesOf(recordFor(request.include ?? []));

export type PageRecord = z.output<typeof record>;
export type PagesBrowseResponse = z.output<typeof responses.browse>;
/** The body of a `read` response. */
export type PageResponse = z.output<typeof responses.read>;
