import { z } from 'zod';
import { camelKeys } from '../../lib/case-keys';
import { Attribution, AttributionColumns } from '../../lib/db-types/attribution';
import { fitted } from '../../lib/db-types/text';

/** Stripe refuses a metadata value over 500 characters, so each is cut to fit. */
const MetadataValue = fitted(500).optional();

/**
 * As Ghost writes attribution into a subscription's or a donation session's metadata, and as a
 * session opened before Ghost kept pending checkouts carries it.
 */
const AttributionKeys = z.object({
  attribution_id: MetadataValue,
  attribution_url: MetadataValue,
  attribution_type: MetadataValue,
  referrer_source: MetadataValue,
  referrer_medium: MetadataValue,
  referrer_url: MetadataValue,
  utm_source: MetadataValue,
  utm_medium: MetadataValue,
  utm_campaign: MetadataValue,
  utm_term: MetadataValue,
  utm_content: MetadataValue,
} satisfies Record<keyof z.output<typeof AttributionColumns>, typeof MetadataValue>);

/** Metadata that holds attribution among other keys. */
export const AttributionMetadata = AttributionKeys.loose();

/**
 * Reads only the attribution keys, as a client's own keys pass on into the same metadata. Writing
 * leaves out each part Ghost doesn't know, as Stripe reads an empty value as removing its key.
 */
export const StripeAttribution = z.codec(AttributionKeys, Attribution, {
  decode: ({ attribution_id: id, attribution_url: url, attribution_type: type, ...rest }) => ({
    id,
    url,
    type,
    ...camelKeys(rest),
  }),
  encode: (attribution) =>
    Object.fromEntries(
      Object.entries(AttributionColumns.parse(attribution)).filter(
        (entry): entry is [string, string] => entry[1] !== null,
      ),
    ),
});
