import { slugs } from './api-contracts/admin';
import { enforcedForScoped, type Reader } from './reader';

/** A generated slug as the reader may receive it. */
export function slugSchema(reader: Reader) {
  return enforcedForScoped(reader, slugs.record);
}
