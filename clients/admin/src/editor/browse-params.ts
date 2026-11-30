import { hasAdminAccess, type User } from '@tryghost/admin-x-framework/api/users';

export { PAID_TIERS_SEARCH_PARAMS } from '@/shared/use-browse-all-paid-tiers';

/**
 * Browse search params the editor reads from more than one place. A query's
 * cache key is the serialized URL, so key order here is what shares the entry.
 */

/**
 * Every newsletter, archived ones included. The preview narrows to active ones
 * in the client rather than asking for a second, differently filtered list.
 * Only admins are shown member counts, so only their browse includes them.
 */
export function newslettersSearchParams(user: User | undefined): Record<string, string> {
  return user && hasAdminAccess(user)
    ? { limit: 'all', include: 'count.active_members' }
    : { limit: 'all' };
}
