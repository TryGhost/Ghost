import { emails } from './api-contracts/admin';
import { enforcedForScoped, holds, type Reader } from './reader';

/** Every reader sees whether the email was sent. Delivery and content are independent. */
export function emailSchema(reader: Reader) {
  return enforcedForScoped(reader, emails.emailStatus).extend({
    ...(holds(reader, 'post:read_stats') && emails.emailDelivery.shape),
    ...(holds(reader, 'email:read') && emails.emailContent.shape),
  });
}
