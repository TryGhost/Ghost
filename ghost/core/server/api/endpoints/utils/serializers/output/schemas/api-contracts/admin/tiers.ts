import { z } from 'zod';
import * as contentTiers from '../content/tiers';
import { browseResponse, resourceResponse } from '../response';

export const INCLUDES = contentTiers.INCLUDES;

/** A tier as the Admin API returns it, which is as the Content API returns it. */
export const record = contentTiers.record;

/** The tier record returned for the given `include`. */
export const recordFor = contentTiers.recordFor;

const responsesOf = <Item extends z.ZodType>(item: Item) => ({
  browse: browseResponse('tiers', item),
  read: resourceResponse('tiers', item),
  add: resourceResponse('tiers', item),
  edit: resourceResponse('tiers', item),
});

export const responses = responsesOf(record);

/** The response schemas for a request's parsed options. */
export const responsesFor = (request: { include?: readonly string[] }) =>
  responsesOf(recordFor(request.include ?? []));

export type AdminTierRecord = z.output<typeof record>;
export type AdminTiersBrowseResponse = z.output<typeof responses.browse>;
/** The body of a `read`, `add` or `edit` response. */
export type AdminTierResponse = z.output<typeof responses.read>;
