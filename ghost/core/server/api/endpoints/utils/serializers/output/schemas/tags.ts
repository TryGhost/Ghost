import { tags as adminTags } from './api-contracts/admin';
import { tags as contentTags } from './api-contracts/content';
import { enforcedForScoped, type Reader } from './reader';
import { schemaFor, type ScopeGroups } from './scope-groups';

// Each record has every field an `include` can add, because a response may contain any of them
const records = {
  content: contentTags.recordFor(contentTags.INCLUDES),
  admin: adminTags.recordFor(adminTags.INCLUDES),
};

/** A tag's scope groups. All of a tag's fields are in `always`. */
export function tagGroups(reader: Reader): ScopeGroups {
  return { always: enforcedForScoped(reader, records[reader.api]), scopes: {} };
}

export function tagSchema(reader: Reader) {
  return schemaFor(reader, tagGroups(reader));
}
