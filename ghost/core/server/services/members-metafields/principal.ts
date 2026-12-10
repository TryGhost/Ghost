import errors from '@tryghost/errors';
import parseContext from '../../auth/permissions/parse-context';
import { holds, holdsAsInternal, type HoldsCheck } from '../../auth/policy/capabilities';

export function holdsOf(context: unknown): HoldsCheck {
  const read = parseContext(context);
  if (read.principal && read.principal.kind !== 'anonymous') {
    const principal = read.principal;
    return (key) => holds(principal, key);
  }
  if (read.internal || read.user !== null || read.api_key !== null) {
    return holdsAsInternal;
  }
  throw new errors.NoPermissionError({
    message: 'Members metafields were asked for by a request that names nobody.',
  });
}
