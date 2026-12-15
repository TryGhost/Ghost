import { z } from 'zod';
import * as contentTags from '../content/tags';
import { browseResponse, datetime, resourceResponse } from '../response';

export const INCLUDES = ['count.posts'] as const;

/** A tag as the Admin API returns it: the Content API's tag and its timestamps. */
export const record = contentTags.record.extend({
  created_at: datetime,
  updated_at: datetime.nullable(),
});

/** The tag record returned for the given `include`. */
export const recordFor = (include: readonly string[]) =>
  record.extend({
    ...(include.includes('count.posts') && {
      count: contentTags.recordWithPostCount.shape.count,
    }),
  });

const responsesOf = <Item extends z.ZodType>(item: Item) => ({
  browse: browseResponse('tags', item),
  read: resourceResponse('tags', item),
  add: resourceResponse('tags', item),
  edit: resourceResponse('tags', item),
});

export const responses = responsesOf(record);

/** The response schemas for a request's parsed options. */
export const responsesFor = (request: { include?: readonly string[] }) =>
  responsesOf(recordFor(request.include ?? []));

export type AdminTagRecord = z.output<typeof record>;
export type AdminTagsBrowseResponse = z.output<typeof responses.browse>;
/** The body of a `read`, `add` or `edit` response. */
export type AdminTagResponse = z.output<typeof responses.read>;
