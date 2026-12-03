import { tiers as adminTiers } from './api-contracts/admin';
import { tiers as contentTiers } from './api-contracts/content';
import { enforcedForScoped, type Reader } from './reader';

// With every field an include can add, as a response may hold any of them
const records = {
  content: contentTiers.recordFor(contentTiers.INCLUDES),
  admin: adminTiers.recordFor(adminTiers.INCLUDES),
};

/** A tier as the reader may receive it. */
export function tierSchema(reader: Reader) {
  const record = records[reader.api];

  return enforcedForScoped(reader, record);
}

/**
 * A tier as a post or page lists it. An app never receives the tier's Stripe price IDs, which the
 * tiers endpoint itself never returns.
 */
export function postTierSchema(reader: Reader) {
  const record =
    reader.kind === 'app'
      ? contentTiers.postTierRecord.omit({ monthly_price_id: true, yearly_price_id: true })
      : contentTiers.postTierRecord;

  return enforcedForScoped(reader, record);
}
