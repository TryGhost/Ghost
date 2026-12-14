import type { z } from 'zod';
import { tags as adminTags } from './api-contracts/admin';
import { tags as contentTags } from './api-contracts/content';
import { enforcedForScoped, IDENTIFYING_FIELDS, reads, type Reader } from './reader';

// Each record has every field an `include` can add, because a response may contain any of them
const records = {
  content: contentTags.recordFor(contentTags.INCLUDES),
  admin: adminTags.recordFor(adminTags.INCLUDES),
};

/** A tag as the reader may receive it: named only, where a write is all that gave it the tag. */
export function tagSchema(reader: Reader): z.ZodObject {
  return reads(reader, 'tag')
    ? enforcedForScoped(reader, records[reader.api])
    : contentTags.record.pick(IDENTIFYING_FIELDS);
}
