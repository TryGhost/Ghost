import type { Principal } from '../principal';
import { outOfScope } from './authorize';
import { capabilities } from './capabilities';
import { missingScope, type FinerScope } from './scopes';

/** What the rules read of a post or page as it is stored. */
export type StoredPost = {
  status: string;
  /** The newsletter the post goes out to when it is published, if one is set */
  newsletterId: string | null;
  /** The status of the post's email, or `null` when it has none */
  emailStatus: string | null;
  emailOnly: boolean;
};

export type PostWrite = {
  /**
   * The fields the request sends, as the permission stage picks them. `newsletter` and
   * `email_segment` are the query options of those names.
   */
  attrs: Record<string, unknown>;
  /** The post as stored, for an edit. A create has none. */
  stored?: StoredPost;
  /** Whether the write stores a `published_at` other than the post's, as the save compares them */
  changesPublishedAt: boolean;
};

// Publishing to one of these sends the post's newsletter, as `PostEmailHandler` decides it
const SENDING_STATUSES = ['published', 'sent'];

// A scheduled post goes out on its date, so moving the date decides when it is published
const movesSchedule = ({ stored, changesPublishedAt }: PostWrite) =>
  stored?.status === 'scheduled' && changesPublishedAt;

const changesEmailOnly = (attrs: PostWrite['attrs'], stored: StoredPost) =>
  attrs.email_only !== undefined && attrs.email_only !== stored.emailOnly;

function changesStatus(write: PostWrite): boolean {
  const { attrs, stored } = write;
  if (!stored) {
    return attrs.status !== undefined && attrs.status !== 'draft';
  }
  return (
    (attrs.status !== undefined && attrs.status !== stored.status) ||
    movesSchedule(write) ||
    // Email-only decides whether a scheduled post goes on the site on its date
    (stored.status === 'scheduled' && changesEmailOnly(attrs, stored))
  );
}

// Ghost reads an empty query option as none
const names = (option: unknown) => option !== undefined && option !== '';

function sendsNewsletter(write: PostWrite): boolean {
  const { attrs, stored } = write;
  // Naming a newsletter or its audience asks for a send
  if (names(attrs.newsletter) || names(attrs.email_segment)) {
    return true;
  }
  if (!stored) {
    return attrs.email_only === true;
  }
  if (changesEmailOnly(attrs, stored)) {
    return true;
  }
  // A post that has a newsletter is emailed when it is published, unless its email has been
  // sent. One that is waiting goes out then, and one that failed is sent again
  const awaitsSend = stored.newsletterId !== null && stored.emailStatus !== 'submitted';
  if (!awaitsSend) {
    return false;
  }
  const status = (attrs.status ?? stored.status) as string;
  const publishes = SENDING_STATUSES.includes(status) && !SENDING_STATUSES.includes(stored.status);
  const schedules =
    status === 'scheduled' && (stored.status !== 'scheduled' || movesSchedule(write));
  return publishes || schedules;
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
  if (sendsNewsletter(write)) {
    needed.push('post:send_newsletter');
  }
  return needed;
}

/**
 * The refusal of a post or page write the principal's scopes don't allow, naming the first
 * finer scope it lacks. `undefined` when they allow the write, as they always do for a principal
 * with no scopes to limit it, such as a staff user: `describe` is only called for one that has.
 */
export async function postWriteRefusal(
  principal: Principal | null | undefined,
  describe: () => Promise<PostWrite>,
) {
  if (!principal) {
    return undefined;
  }
  const { scopes } = capabilities(principal);
  if (scopes === 'unlimited') {
    return undefined;
  }
  const missing = missingScope(scopes, finerScopesFor(await describe()));
  return missing === undefined ? undefined : outOfScope(principal, missing);
}
