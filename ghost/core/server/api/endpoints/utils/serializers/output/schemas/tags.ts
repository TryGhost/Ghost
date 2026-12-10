import type { z } from 'zod';
import { tags as adminTags } from './api-contracts/admin';
import { tags as contentTags } from './api-contracts/content';
import { enforcedForScoped, reads, type Reader } from './reader';
import { IDENTIFYING_FIELDS, schemaFor, type ScopeGroups } from './scope-groups';

// Each record has every field an `include` can add, because a response may contain any of them
const records = {
  content: contentTags.recordFor(contentTags.INCLUDES),
  admin: adminTags.recordFor(adminTags.INCLUDES),
};

export function tagGroups(reader: Reader): ScopeGroups {
  return { always: enforcedForScoped(reader, records[reader.api]), scopes: {} };
}

/** A tag as the reader may receive it: named only, where a write is all that gave it the tag. */
export function tagSchema(reader: Reader): z.ZodObject {
  const record = schemaFor(reader, tagGroups(reader));

  return reads(reader, 'tag') ? record : record.pick(IDENTIFYING_FIELDS);
}
