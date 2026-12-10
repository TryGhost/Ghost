import { tags as adminTags } from './api-contracts/admin';
import { tags as contentTags } from './api-contracts/content';
import { enforcedForScoped, type Reader } from './reader';
import { schemaFor, type ScopeGroups } from './scope-groups';

// With every field an include can add, as a response may hold any of them
const records = {
  content: contentTags.recordFor(contentTags.INCLUDES),
  admin: adminTags.recordFor(adminTags.INCLUDES),
};

/** A tag in groups. A tag has only its `always` group. */
export function tagGroups(reader: Reader): ScopeGroups {
  return { always: enforcedForScoped(reader, records[reader.api]), scopes: {} };
}

/** A tag as the reader may receive it. */
export function tagSchema(reader: Reader) {
  return schemaFor(reader, tagGroups(reader));
}
