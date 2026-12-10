import { emails } from './api-contracts/admin';
import { enforcedForScoped, type Reader } from './reader';
import { schemaFor, type ScopeGroups } from './scope-groups';

/**
 * An email in groups. Its status says whether a post went out as an email, so it comes with the
 * post. Only the Admin API returns emails.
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

/** An email as the reader may receive it. */
export function emailSchema(reader: Reader) {
  return schemaFor(reader, emailGroups(reader));
}
