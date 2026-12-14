import { users } from './api-contracts/admin';
import { authors } from './api-contracts/content';
import { holds, type Reader } from './reader';

const author = authors.recordFor(authors.INCLUDES);
const user = users.recordFor(users.INCLUDES);

/** Even an unlimited Content API reader gets only the public author record. */
export function userSchema(reader: Reader) {
  return reader.api === 'admin' && holds(reader, 'user:read_private') ? user : author;
}
