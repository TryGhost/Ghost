import { slugs } from './api-contracts/admin';
import { enforcedForScoped, type Reader } from './reader';

export function slugSchema(reader: Reader) {
  return enforcedForScoped(reader, slugs.record);
}
