import { emails } from './api-contracts/admin';
import { enforcedForScoped, type Reader } from './reader';
import { schemaFor, type ScopeGroups } from './scope-groups';

/**
 * An email's scope groups. Every reader receives its `status`, which shows whether the post was
 * sent as an email. Only the Admin API returns emails.
 */
export function emailGroups(reader: Reader): ScopeGroups {
  return {
    always: enforcedForScoped(reader, emails.emailStatus),
    scopes: {
      'post:read_stats': emails.emailDelivery.shape,
      'email:read': emails.emailContent.shape,
    },
  };
}

export function emailSchema(reader: Reader) {
  return schemaFor(reader, emailGroups(reader));
}
