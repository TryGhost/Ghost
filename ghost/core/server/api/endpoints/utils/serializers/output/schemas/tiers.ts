import { tiers as adminTiers } from './api-contracts/admin';
import { tiers as contentTiers } from './api-contracts/content';
import { enforcedForScoped, isScoped, type Reader } from './reader';
import type { ScopeGroups } from './scope-groups';

// Each record has every field an `include` can add, because a response may contain any of them
const records = {
  content: contentTiers.recordFor(contentTiers.INCLUDES),
  admin: adminTiers.recordFor(adminTiers.INCLUDES),
};

export function tierSchema(reader: Reader) {
  const record = records[reader.api];

  return enforcedForScoped(reader, record);
}

/**
 * A tier's scope groups when it is listed on a post or page. A scoped reader never receives the
 * tier's Stripe price IDs. The tiers endpoint doesn't return them either, so no scope unlocks
 * them. An unlimited reader still receives them, because its responses must not change.
 */
export function postTierGroups(reader: Reader): ScopeGroups {
  const record = isScoped(reader)
    ? contentTiers.postTierRecord.omit({ monthly_price_id: true, yearly_price_id: true })
    : contentTiers.postTierRecord;

  return { always: enforcedForScoped(reader, record), scopes: {} };
}
