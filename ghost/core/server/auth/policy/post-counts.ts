import type { Principal } from '../principal';
import { capabilities } from './capabilities';
import { missingScope } from './scopes';

/**
 * Whether the count of a tag's or a staff user's posts holds only its published posts, as the
 * site shows them. It does for a principal whose scopes don't let it list posts.
 */
export function countsPublishedPostsOnly(principal: Principal | null | undefined): boolean {
  return !!principal && missingScope(capabilities(principal).scopes, ['post:browse']) !== undefined;
}
