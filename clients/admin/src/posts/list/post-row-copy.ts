import { formatNumber } from '@tryghost/shade/utils';
import { formatPostTime } from '@/posts/list/post-time';
import {
  getAudiencePhrase,
  getScheduledAudience,
  type ScheduledAudience,
} from '@/posts/list/scheduled-audience';
import type { PostListItem } from '@/posts/list/hooks/use-posts-list';
import type { PostResource } from '@/posts/list/post-resource';

/**
 * Every string a post row renders, as pure functions. Kept out of the
 * component because the wording and the conditions behind it are far easier to
 * get subtly wrong than the layout, and far harder to eyeball.
 */

type PostStatus = 'draft' | 'scheduled' | 'published' | 'sent';

function statusOf(post: PostListItem): PostStatus {
  return post.status ?? 'draft';
}

/**
 * A *post*, live, whose email failed. The status gate
 * matters — un-publishing a post whose newsletter failed leaves the email
 * record attached, and without it that draft would render as an error.
 */
export function didPostEmailFail(post: PostListItem, resource: PostResource = 'posts'): boolean {
  const status = statusOf(post);

  return (
    resource === 'posts' &&
    (status === 'published' || status === 'sent') &&
    post.email?.status === 'failed'
  );
}

function didEmailFail(post: PostListItem): boolean {
  return post.email?.status === 'failed';
}

/**
 * A *post* (never a page), live, with a non-failed
 * email. The page guard matters because a page carrying stray email data would
 * otherwise be described as sent.
 */
function wasEmailed(post: PostListItem, resource: PostResource = 'posts'): boolean {
  const status = statusOf(post);

  return (
    resource === 'posts' &&
    (status === 'published' || status === 'sent') &&
    Boolean(post.email) &&
    !didEmailFail(post)
  );
}

/** Comma-joined author names, falling back to the email for un-named staff. */
export function getPostAuthorNames(post: PostListItem): string {
  return (post.authors ?? [])
    .map((author) => author.name || author.email)
    .filter(Boolean)
    .join(', ');
}

/**
 * Drafts and scheduled posts have no meaningful publish date, so the list
 * shows when they were last touched instead.
 */
export function getPostDateField(post: PostListItem): 'updated_at' | 'published_at' {
  const status = statusOf(post);

  return status === 'draft' || status === 'scheduled' ? 'updated_at' : 'published_at';
}

export function getPostDate(post: PostListItem): string | undefined {
  return (
    (getPostDateField(post) === 'updated_at' ? post.updated_at : post.published_at) ?? undefined
  );
}

export interface PostMetaLine {
  /** "By Ada, Grace" — null when the post has no authors at all. */
  byline: string | null;
  primaryTagName: string | null;
}

export function getPostMetaLine(post: PostListItem): PostMetaLine {
  const authors = getPostAuthorNames(post);

  return {
    byline: authors ? `By ${authors}` : null,
    primaryTagName: post.primary_tag?.name ?? null,
  };
}

/**
 * The meta line as separable parts, so the row can join them without emitting
 * a dangling separator — a post with no authors would otherwise read
 * " – 13 Jul 2026".
 */
export function getPostMetaParts(
  post: PostListItem,
  { timezone, now }: PostStatusDetailOptions = {},
): string[] {
  const { byline, primaryTagName } = getPostMetaLine(post);
  const date = getPostDate(post);

  return [
    byline,
    primaryTagName ? `in ${primaryTagName}` : null,
    date ? formatPostTime(date, { timezone, absolute: true, short: true, now }) : null,
  ].filter((part): part is string => Boolean(part));
}

/** The date's title attribute, prefixed so it has context. */
export function getPostDateTooltip(
  post: PostListItem,
  { timezone, now }: PostStatusDetailOptions = {},
): string | undefined {
  const date = getPostDate(post);

  if (!date) {
    return undefined;
  }

  const prefix = getPostDateField(post) === 'updated_at' ? 'Updated' : 'Published';

  return `${prefix} ${formatPostTime(date, { timezone, absolute: true, now })}`;
}

/** The always-visible status text. */
export function getPostStatusLabel(post: PostListItem, resource: PostResource = 'posts'): string {
  switch (statusOf(post)) {
    case 'scheduled':
      return 'Scheduled';
    case 'published':
      if (didPostEmailFail(post, resource)) {
        return 'Published but failed to send newsletter';
      }
      return wasEmailed(post, resource) ? 'Published and sent' : 'Published';
    case 'sent':
      return didPostEmailFail(post, resource) ? 'Failed to send newsletter' : 'Sent';
    default:
      return 'Draft';
  }
}

export interface PostStatusDetailOptions {
  timezone?: string;
  now?: Date;
  resource?: PostResource;
}

/**
 * One piece of the hover detail. The audience stays structured, so the row can
 * count it when the detail is shown and attach the breakdown of a "specific"
 * audience to just those words.
 */
export type PostStatusDetailPart =
  | { kind: 'text'; text: string }
  | { kind: 'audience'; audience: ScheduledAudience };

function textPart(text: string): PostStatusDetailPart {
  return { kind: 'text', text };
}

/**
 * The detail as one line of text, parts joined by single spaces. The audience
 * includes its count once the row has one.
 */
export function getPostStatusDetailText(
  parts: PostStatusDetailPart[],
  recipientCount?: number | null,
): string {
  return parts
    .map((part) =>
      part.kind === 'audience' ? getAudiencePhrase(part.audience.kind, recipientCount) : part.text,
    )
    .join(' ');
}

/**
 * The extra text revealed on hover: who a scheduled post will go to and when,
 * or how many members of which newsletter already received it. `null` when
 * there is nothing to add.
 */
export function getPostStatusDetail(
  post: PostListItem,
  { timezone, now, resource = 'posts' }: PostStatusDetailOptions = {},
): PostStatusDetailPart[] | null {
  const status = statusOf(post);

  if (status === 'scheduled') {
    // Email-only posts are never "published".
    const lead = post.email_only
      ? 'to be sent'
      : `to be published${post.newsletter ? ' and sent' : ''}`;
    const audience = getScheduledAudience(post.email_segment, post.newsletter);
    const newsletterName = post.newsletter?.name;
    // A post with no publish date yields an empty `when`, dropped rather than
    // left as a double space.
    const when = formatPostTime(post.published_at, { timezone, scheduled: true, now });

    return [
      textPart(audience ? `${lead} to` : lead),
      ...(audience ? [{ kind: 'audience' as const, audience }] : []),
      ...(audience && newsletterName ? [textPart(`of ${newsletterName}`)] : []),
      ...(when ? [textPart(when)] : []),
    ];
  }

  if (wasEmailed(post, resource)) {
    const count = post.email?.email_count ?? 0;
    const newsletterName = post.newsletter?.name;
    const members = `to ${formatNumber(count)} ${count === 1 ? 'member' : 'members'}`;
    return [textPart(newsletterName ? `${members} of ${newsletterName}` : members)];
  }

  return null;
}
