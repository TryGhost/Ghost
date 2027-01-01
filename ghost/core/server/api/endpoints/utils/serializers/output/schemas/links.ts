import { links } from './api-contracts/admin';
import { enforcedForScoped, type Reader } from './reader';

export function linkSchema(reader: Reader) {
  return enforcedForScoped(reader, links.record);
}
