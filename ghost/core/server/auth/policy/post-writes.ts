import errors from '@tryghost/errors';
import type { Principal } from '../principal';
import { appInputNotAllowed } from './app-refusals';
import { noPermission, outOfScope } from './authorize';
import { capabilities, type Capabilities, type Capability } from './capabilities';
import { changesCodeInjection, codeInjectionRefusal, type CodeInjection } from './code-injection';
import { missingScope } from './scopes';

/**
 * A post or page, as far as the rules read it: as it is stored, or for a new one, as Ghost
 * creates it when the request says nothing more.
 */
export type PostState = {
  status: string;
  /** The newsletter the post goes out to when it is published, if one is set */
  newsletterId: string | null;
  /** The status of the post's email, or `null` when it has none */
  emailStatus: string | null;
  emailOnly: boolean;
  visibility: string;
  /** The paid tiers that can read it. They only count while the visibility is `tiers`. */
  tierIds: readonly string[];
  /** In order, the primary author first */
  authorIds: readonly string[];
  codeInjection: CodeInjection;
  /** The body in Ghost's former format, when the post has one */
  mobiledoc: string | null;
};

/** An author the request names. */
export type NamedAuthor = {
  /** The staff user the entry matches, if any does */
  id: string | null;
  /** The field the entry names them by, if it has one */
  by: 'id' | 'slug' | 'email' | null;
};

/**
 * What a post write does with a tag it names: attaches one that exists, creates one that doesn't,
 * or changes the name or slug of one that exists.
 */
export type TagUse = 'attached' | 'created' | 'edited';

export type PostWrite = {
  /**
   * The fields and query options the request sends, as `postWriteAttrs` picks them for the
   * permission stage
   */
  attrs: Record<string, unknown>;
  /** What the write starts from */
  from: PostState;
  /** Whether the write stores a `published_at` other than the post's, as the save compares them */
  changesPublishedAt: boolean;
  /** The authors `attrs.authors` names, in order, when the request names any */
  authors?: readonly NamedAuthor[];
  /** What the write would do with each tag entry the save keeps, when the request names any */
  tags?: readonly TagUse[];
};

// Publishing to one of these sends the post's newsletter, as `PostEmailHandler` decides it
const SENDING_STATUSES = ['published', 'sent'];

// A scheduled post goes out on its date, so moving the date decides when it is published
const movesSchedule = ({ from, changesPublishedAt }: PostWrite) =>
  from.status === 'scheduled' && changesPublishedAt;

const changesEmailOnly = ({ attrs, from }: PostWrite) =>
  attrs.email_only !== undefined && attrs.email_only !== from.emailOnly;

const changesStatus = (write: PostWrite) =>
  (write.attrs.status !== undefined && write.attrs.status !== write.from.status) ||
  movesSchedule(write) ||
  // Email-only decides whether a scheduled post goes on the site on its date
  (write.from.status === 'scheduled' && changesEmailOnly(write));

// Ghost reads an empty query option as none
const names = (option: unknown) => option !== undefined && option !== '';

function sendsNewsletter(write: PostWrite): boolean {
  const { attrs, from } = write;
  // Naming a newsletter or its audience asks for a send
  if (names(attrs.newsletter) || names(attrs.email_segment)) {
    return true;
  }
  if (changesEmailOnly(write)) {
    return true;
  }
  // A post that has a newsletter is emailed when it is published, unless its email has been
  // sent. One that is waiting goes out then, and one that failed is sent again
  const awaitsSend = from.newsletterId !== null && from.emailStatus !== 'submitted';
  if (!awaitsSend) {
    return false;
  }
  const status = (attrs.status ?? from.status) as string;
  const publishes = SENDING_STATUSES.includes(status) && !SENDING_STATUSES.includes(from.status);
  const schedules = status === 'scheduled' && (from.status !== 'scheduled' || movesSchedule(write));
  return publishes || schedules;
}

const visibilityAfter = ({ attrs, from }: PostWrite) =>
  attrs.visibility !== undefined ? attrs.visibility : from.visibility;

const idsOf = (tiers: unknown): unknown[] =>
  Array.isArray(tiers) ? tiers.map((tier: { id?: unknown } | null) => tier?.id) : [];

function changesAccess(write: PostWrite): boolean {
  const { attrs, from } = write;
  if (visibilityAfter(write) !== from.visibility) {
    return true;
  }
  if (from.visibility !== 'tiers' || attrs.tiers === undefined) {
    return false;
  }
  const sent = new Set(idsOf(attrs.tiers));
  return sent.size !== from.tierIds.length || from.tierIds.some((id) => !sent.has(id));
}

const changesAuthors = ({ authors, from }: PostWrite) =>
  authors !== undefined &&
  (authors.length !== from.authorIds.length ||
    authors.some((author, index) => author.id !== from.authorIds[index]));

/**
 * The scopes a post or page write needs, beside `post:add` or `post:edit`: the finer scopes of
 * what it would change, and the tag scopes of what it would do to tags. A write that sends back
 * a post as it is stored needs none.
 */
export function scopesForPostWrite(write: PostWrite): Capability[] {
  const needed: Capability[] = [];
  if (changesStatus(write)) {
    needed.push('post:set_status');
  }
  if (sendsNewsletter(write)) {
    needed.push('post:send_newsletter');
  }
  if (changesAccess(write)) {
    needed.push('post:set_access');
  }
  if (changesAuthors(write)) {
    needed.push('post:set_authors');
  }
  if (changesCodeInjection(write.attrs, write.from.codeInjection)) {
    needed.push('post:set_code_injection');
  }
  if (write.tags?.includes('created')) {
    needed.push('tag:add');
  }
  if (write.tags?.includes('edited')) {
    needed.push('tag:edit');
  }
  return needed;
}

// `source` and `convert_to_lexical` rebuild a post's content from HTML or mobiledoc, and
// `force_rerender` renders the stored content again
export const LEGACY_OPTIONS = ['source', 'force_rerender', 'convert_to_lexical'] as const;

/**
 * The refusal of an input no scoped principal may send, as no scope stands for it: a query
 * option that rebuilds or re-renders the post's content, and a changed `mobiledoc` body.
 */
function legacyInputRefusal(principal: Principal, { attrs, from }: PostWrite) {
  const option = LEGACY_OPTIONS.find((name) => attrs[name] !== undefined);
  const changesMobiledoc =
    attrs.mobiledoc !== undefined && attrs.mobiledoc !== null && attrs.mobiledoc !== from.mobiledoc;
  if (option === undefined && !changesMobiledoc) {
    return undefined;
  }
  return principal.kind === 'app'
    ? appInputNotAllowed(option ? `use the ${option} parameter` : 'change a mobiledoc body')
    : noPermission();
}

/** The refusal of a write that lacks `missing`. */
const lacking = (principal: Principal, missing: Capability) =>
  missing === 'post:set_code_injection' || missing === 'tag:set_code_injection'
    ? codeInjectionRefusal(principal)
    : outOfScope(principal, missing);

const invalidAuthors = (message: string) =>
  new errors.ValidationError({ message, property: 'authors' });

/**
 * The refusal of authors named as a scoped principal may not: by no field, or by email, unless
 * the principal reads staff emails. It doesn't depend on whom the entry matches.
 */
function namingRefusal(scopes: ReadonlySet<string>, authors: readonly NamedAuthor[] = []) {
  const misnamed = authors.some(
    ({ by }) => by === null || (by === 'email' && !scopes.has('user:read_private')),
  );
  return misnamed ? invalidAuthors('Name each author by `id` or `slug`.') : undefined;
}

/** The refusal of an author who is no staff user, as the post would go to the Owner instead. */
const unknownAuthorRefusal = (authors: readonly NamedAuthor[] = []) =>
  authors.some((author) => author.id === null)
    ? invalidAuthors('No staff user has the `id` or `slug` an author is named by.')
    : undefined;

/**
 * The fields of a write to leave out for these scopes. A post's tiers only count while its
 * visibility is `tiers`, so tiers sent for any other post are not a change of access, and are
 * dropped unless the scopes allow one.
 */
function fieldsLeftOut(scopes: ReadonlySet<string>, write: PostWrite): string[] {
  const idleTiers = write.attrs.tiers !== undefined && visibilityAfter(write) !== 'tiers';
  return idleTiers && !scopes.has('post:set_access') ? ['tiers'] : [];
}

export type PostWriteLimits = {
  /** Why the scopes don't allow the write, when they don't */
  refusal?: Error;
  /** The fields to leave out of a write they allow */
  excludedAttrs: string[];
};

function limitsFor(
  principal: Principal,
  scopes: Exclude<Capabilities['scopes'], 'unlimited'>,
  write: PostWrite,
): PostWriteLimits {
  const missing = missingScope(scopes, scopesForPostWrite(write));
  const refusal =
    namingRefusal(scopes, write.authors) ??
    (missing === undefined
      ? (legacyInputRefusal(principal, write) ?? unknownAuthorRefusal(write.authors))
      : lacking(principal, missing));
  return refusal ? { refusal, excludedAttrs: [] } : { excludedAttrs: fieldsLeftOut(scopes, write) };
}

/**
 * How the principal's scopes limit a post or page write: the refusal of one they don't allow,
 * naming the first scope it lacks, or the fields to leave out of one they do. A principal
 * with no scopes to limit it, such as a staff user, has no limits, and `describe` is only called
 * for one that has.
 */
export async function postWriteLimits(
  principal: Principal | null | undefined,
  describe: () => Promise<PostWrite>,
): Promise<PostWriteLimits> {
  if (!principal) {
    return { excludedAttrs: [] };
  }
  const { scopes } = capabilities(principal);
  return scopes === 'unlimited'
    ? { excludedAttrs: [] }
    : limitsFor(principal, scopes, await describe());
}

/** A bulk edit of posts or pages, as far as the rules read it. */
export type BulkPostEdit = {
  /** The action the request names, if it names one */
  action: string | undefined;
  /** What an `addTag` would do with each tag it names */
  tags?: readonly TagUse[];
  /** Whether an `addTag` gives code injection for a tag it names without an `id` */
  tagCodeInjection?: boolean;
};

/**
 * The scopes a bulk edit needs beside `post:edit`, by what its action does to each post, or
 * `undefined` for an action the rules don't know, which no scoped principal may take.
 */
export function scopesForBulkPostEdit({
  action,
  tags,
  tagCodeInjection,
}: BulkPostEdit): Capability[] | undefined {
  switch (action) {
    case 'unpublish':
      return ['post:set_status'];
    case 'unschedule':
      // Unscheduling in bulk also turns email-only off
      return ['post:set_status', 'post:send_newsletter'];
    case 'access':
      return ['post:set_access'];
    case 'addTag':
      return [
        ...(tags?.includes('created') ? (['tag:add'] as const) : []),
        ...(tagCodeInjection ? (['tag:set_code_injection'] as const) : []),
      ];
    case 'feature':
    case 'unfeature':
      return [];
    default:
      return undefined;
  }
}

/**
 * The refusal of a bulk edit the principal's scopes don't allow, naming the first scope it
 * lacks. As with one post's write, `describe` is only called for a principal that has scopes.
 */
export async function bulkPostEditRefusal(
  principal: Principal | null | undefined,
  describe: () => Promise<BulkPostEdit>,
) {
  if (!principal) {
    return undefined;
  }
  const { scopes } = capabilities(principal);
  if (scopes === 'unlimited') {
    return undefined;
  }
  const needed = scopesForBulkPostEdit(await describe());
  if (needed === undefined) {
    return principal.kind === 'app' ? appInputNotAllowed('take this bulk action') : noPermission();
  }
  const missing = missingScope(scopes, needed);
  return missing === undefined ? undefined : lacking(principal, missing);
}
