import { emails } from './api-contracts/admin';
import { enforcedForScoped, type Reader } from './reader';

/**
 * An email as the reader may receive it. Only the Admin API returns emails. An app receives how
 * sending went, never who the email went to or what it said.
 */
export function emailSchema(reader: Reader) {
  return enforcedForScoped(reader, reader.kind === 'app' ? emails.emailDelivery : emails.record);
}
