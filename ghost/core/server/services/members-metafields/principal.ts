import errors from '@tryghost/errors';
import parseContext from '../../auth/permissions/parse-context';
import { INTERNAL, type Principal } from '../../auth/principal';

export function principalOf(context: unknown): Principal {
  const read = parseContext(context);
  if (read.principal && read.principal.kind !== 'anonymous') {
    return read.principal;
  }
  if (read.internal || read.user !== null || read.api_key !== null) {
    return INTERNAL;
  }
  throw new errors.NoPermissionError({
    message: 'Members metafields were asked for by a request that names nobody.',
  });
}
