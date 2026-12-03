import { emails } from './api-contracts/admin';
import { enforcedForScoped, holds, type Reader } from './reader';

/**
 * An email as the reader may receive it. Only the Admin API returns emails. Who an email went to
 * and what it said need `email:read`, so any other reader receives how sending went.
 */
export function emailSchema(reader: Reader) {
  const record = holds(reader, 'email:read') ? emails.record : emails.emailDelivery;

  return enforcedForScoped(reader, record);
}
