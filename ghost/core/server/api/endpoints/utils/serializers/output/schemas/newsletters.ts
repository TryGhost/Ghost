import { newsletters as adminNewsletters } from './api-contracts/admin';
import { newsletters as contentNewsletters } from './api-contracts/content';
import { enforcedForScoped, type Reader } from './reader';

// With every field an include can add, as a response may hold any of them
const records = {
  content: contentNewsletters.record,
  admin: adminNewsletters.recordFor(adminNewsletters.INCLUDES),
};

/** A newsletter as the reader may receive it. */
export function newsletterSchema(reader: Reader) {
  const record = records[reader.api];

  return enforcedForScoped(reader, record);
}
