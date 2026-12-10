import { z } from 'zod';
import { browseResponse, datetime, id } from '../response';

export const INCLUDES = ['requirements'] as const;

const price = z.number().int().nonnegative();

const port = z.strictObject({ port: z.string(), field: z.string().optional() });

/** Information a tier requires from its members, such as a shipping address or phone number. */
const requirement = z.strictObject({
  name: z.enum(['shipping', 'phone']),
  ports: z.strictObject({
    recipient: port.optional(),
    address: port.optional(),
    number: port.optional(),
  }),
  countries: z.array(z.string()).optional(),
});

/** A tier as the Content API returns it. A free tier has no currency or prices. */
export const record = z.strictObject({
  id,
  name: z.string(),
  description: z.string().nullable(),
  slug: z.string(),
  active: z.boolean(),
  type: z.enum(['paid', 'free']),
  welcome_page_url: z.string().nullable(),
  created_at: datetime,
  updated_at: datetime.nullable(),
  visibility: z.enum(['public', 'none']),
  benefits: z.array(z.string()).nullable(),
  currency: z.string().optional(),
  monthly_price: price.optional(),
  yearly_price: price.optional(),
  trial_days: z.number().int().nonnegative(),
});

/** A tier read with `include=requirements`. */
export const recordWithRequirements = record.extend({ requirements: z.array(requirement) });

/** The tier record returned for the given `include`. */
export const recordFor = (include: readonly string[]) =>
  include.includes('requirements') ? recordWithRequirements : record;

/**
 * A tier on a post or page. It is the tier's database row, so it has every price field, even for
 * a free tier, and no benefits.
 */
export const postTierRecord = record
  .omit({ benefits: true, currency: true, monthly_price: true, yearly_price: true })
  .extend({
    currency: z.string().nullable(),
    monthly_price: price.nullable(),
    yearly_price: price.nullable(),
    monthly_price_id: z.string().nullable(),
    yearly_price_id: z.string().nullable(),
  });

const responsesOf = <Item extends z.ZodType>(item: Item) => ({
  browse: browseResponse('tiers', item),
});

export const responses = responsesOf(record);
export const responsesWithRequirements = responsesOf(recordWithRequirements);

/** The response schemas for a request's parsed options. */
export const responsesFor = (request: { include?: readonly string[] }) =>
  request.include?.includes('requirements') ? responsesWithRequirements : responses;

export type TierRecord = z.output<typeof record>;
export type TierRecordWithRequirements = z.output<typeof recordWithRequirements>;
export type PostTierRecord = z.output<typeof postTierRecord>;
export type TiersBrowseResponse = z.output<typeof responses.browse>;
