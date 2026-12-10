import { site } from './api-contracts/admin';
import { enforcedForScoped, type Reader } from './reader';

export function siteSchema(reader: Reader) {
  return enforcedForScoped(reader, site.record);
}
