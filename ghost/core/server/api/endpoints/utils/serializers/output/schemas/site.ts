import { site } from './api-contracts/admin';
import { enforcedForScoped, type Reader } from './reader';

/** What the site shows anyone about itself, as the reader may receive it. */
export function siteSchema(reader: Reader) {
  return enforcedForScoped(reader, site.record);
}
