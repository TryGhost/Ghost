import { tags as adminTags } from './api-contracts/admin';
import { tags as contentTags } from './api-contracts/content';
import { enforcedForScoped, type Reader } from './reader';
import { withScopes, type Groups } from './scope-groups';

// With every field an include can add, as a response may hold any of them
const records = {
  content: contentTags.recordFor(contentTags.INCLUDES),
  admin: adminTags.recordFor(adminTags.INCLUDES),
};

/** A tag in groups. A tag has only its own. */
export function tagGroups(reader: Reader): Groups {
  return { own: enforcedForScoped(reader, records[reader.api]), scopes: {} };
}

/** A tag as the reader may receive it. */
export function tagSchema(reader: Reader) {
  return withScopes(reader, tagGroups(reader));
}
