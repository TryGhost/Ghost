import { emails } from './api-contracts/admin';
import { enforcedForScoped, type Reader } from './reader';

/** An email as the reader may receive it. Only the Admin API returns emails. */
export function emailSchema(reader: Reader) {
  return enforcedForScoped(reader, emails.record);
}
