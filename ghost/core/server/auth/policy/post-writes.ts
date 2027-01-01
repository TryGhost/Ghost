import type { Principal } from '../principal';
import { outOfScope } from './authorize';
import { capabilities } from './capabilities';
import { missingScope, type FinerScope } from './scopes';

/** What the rules read of a post or page as it is stored. */
export type StoredPost = {
  status: string;
};

export type PostWrite = {
  /** The fields the request sends, as the permission stage picks them */
  attrs: Record<string, unknown>;
  /** The post as stored, for an edit. A create has none. */
  stored?: StoredPost;
  /** Whether the write stores a `published_at` other than the post's, as the save compares them */
  changesPublishedAt: boolean;
};

function changesStatus({ attrs, stored, changesPublishedAt }: PostWrite): boolean {
  const { status } = attrs;
  if (!stored) {
    return status !== undefined && status !== 'draft';
  }
  if (status !== undefined && status !== stored.status) {
    return true;
  }
  // A scheduled post goes out on its date, so moving the date decides when it is published
  return stored.status === 'scheduled' && changesPublishedAt;
}

/**
 * The finer scopes a post or page write needs, beside `post:add` or `post:edit`. Each is judged
 * on what the write would change, so a write that sends back a post as it is stored needs none.
 */
export function finerScopesFor(write: PostWrite): FinerScope[] {
  const needed: FinerScope[] = [];
  if (changesStatus(write)) {
    needed.push('post:set_status');
  }
  return needed;
}

/**
 * The refusal of a post or page write the principal's scopes don't allow, naming the first
 * finer scope it lacks. `undefined` when they allow the write, as they always do for a principal
 * with no scopes to limit it, such as a staff user. `describe` gives the write, and is only
 * called for a principal that has scopes.
 */
export function postWriteRefusal(
  principal: Principal | null | undefined,
  describe: () => PostWrite,
) {
  if (!principal) {
    return undefined;
  }
  const { scopes } = capabilities(principal);
  if (scopes === 'unlimited') {
    return undefined;
  }
  const missing = missingScope(scopes, finerScopesFor(describe()));
  return missing === undefined ? undefined : outOfScope(principal, missing);
}
