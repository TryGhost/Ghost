import { tiers as adminTiers } from './api-contracts/admin';
import { tiers as contentTiers } from './api-contracts/content';
import { enforcedForScoped, isScoped, type Reader } from './reader';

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
 * A tier as a post or page lists it. A reader with a scope list never receives the tier's Stripe
 * price IDs, which the tiers endpoint itself never returns, so no scope opens them. Readers with
 * unlimited scopes keep them, as their responses must not change.
 */
export function postTierSchema(reader: Reader) {
  const record = isScoped(reader)
    ? contentTiers.postTierRecord.omit({ monthly_price_id: true, yearly_price_id: true })
    : contentTiers.postTierRecord;

  return enforcedForScoped(reader, record);
}
