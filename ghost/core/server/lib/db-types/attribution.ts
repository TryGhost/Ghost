import { z } from 'zod';
import tables from '../../data/schema/schema';
import { snakeKeys } from '#support/objects';
import { fitted } from '#support/database';

// Members, subscriptions and donations record attribution in columns of the same lengths.
const columns = tables.members_created_events;

/**
 * Where a visitor came from, as the attribution columns hold it. A part Ghost doesn't know is
 * null, and each URL, referrer and UTM tag is cut to its column.
 */
export const Attribution = z.object({
  id: z.string().nullable().default(null),
  url: fitted(columns.attribution_url.maxlength).nullable().default(null),
  type: z.string().nullable().default(null),
  referrerSource: fitted(columns.referrer_source.maxlength).nullable().default(null),
  referrerMedium: fitted(columns.referrer_medium.maxlength).nullable().default(null),
  referrerUrl: fitted(columns.referrer_url.maxlength).nullable().default(null),
  utmSource: fitted(columns.utm_source.maxlength).nullable().default(null),
  utmMedium: fitted(columns.utm_medium.maxlength).nullable().default(null),
  utmCampaign: fitted(columns.utm_campaign.maxlength).nullable().default(null),
  utmTerm: fitted(columns.utm_term.maxlength).nullable().default(null),
  utmContent: fitted(columns.utm_content.maxlength).nullable().default(null),
});
export type Attribution = z.output<typeof Attribution>;

export const AttributionColumns = Attribution.transform(({ id, url, type, ...rest }) => ({
  attribution_id: id,
  attribution_url: url,
  attribution_type: type,
  ...snakeKeys(rest),
}));
