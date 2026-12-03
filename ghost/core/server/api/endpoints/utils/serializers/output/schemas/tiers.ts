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

/** A tier as a post or page lists it. */
export function postTierSchema(reader: Reader) {
  const record = contentTiers.postTierRecord;

  return enforcedForScoped(reader, record);
}
