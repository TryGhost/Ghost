import PostAnalyticsEmailSendingStatus from '@/posts/analytics/email-sending-status/post-analytics-email-sending-status';
import React from 'react';
import { Separator, Skeleton } from '@tryghost/shade/components';
import moment from 'moment-timezone';
import { formatNumber } from '@tryghost/shade/utils';
import { type Post } from '@/posts/analytics/providers/post-analytics-context';
import { SectionTitle } from './section';
import { CopyGiftLink, GiftLinkMenu } from './gift-link-actions';
import { getSiteTimezone } from '@tryghost/admin-x-framework/utils/get-site-timezone';
import { humanizeRecipientFilter } from '@/posts/list/humanize-recipient-filter';
import { useAnalyticsData } from '@/shared/analytics/use-analytics-data';
import { useBrowseNewsletters } from '@tryghost/admin-x-framework/api/newsletters';
import { useEmailSendingStatusContext } from '@/posts/analytics/email-sending-status/email-sending-status-context';

// EXPLORATION ONLY — never merge (see src/shaping/README.md).
//
// Overview's right column, like member detail's sidebar (members/detail/
// member-detail-sidebar.tsx): what this post was and what it earned. The
// post's facts first, then its numbers, each title over its own hairline:
//
// 1. Details: author, published, sent to, access, tags (View in browser is
//    in the header's ⋯ menu)
// 2. Sending: the send in progress (or failed), moved from under the title;
//    gone once it's sent
// 3. Gift this post: what the gift link does, its visitors, Copy gift link,
//    and Reset in a ⋯ menu
//
// Growth moved to the main column (growth-section.tsx)

// A section's heading with a hairline under it; with `href`, the title is
// the link and hovering the section raises an arrow after it (section.tsx)
const SidebarSection: React.FC<{
  id: string;
  title: string;
  href?: string;
  action?: React.ReactNode;
  testId?: string;
  children: React.ReactNode;
}> = ({ id, title, href, action, testId, children }) => (
  <section aria-labelledby={id} className="group/section flex flex-col gap-5" data-testid={testId}>
    <div className="flex items-center justify-between gap-x-4">
      <SectionTitle href={href} id={id} title={title} />
      {action}
    </div>
    {children}
  </section>
);

// "15 Sep at 9:54am" in the site's timezone, with the year when it isn't
// this one ("15 Sep 2025 at 9:54am")
const formatWhen = (date: string, timezone: string) => {
  const when = moment.tz(date, timezone);
  const sameYear = when.year() === moment.tz(timezone).year();
  return when.format(sameYear ? 'D MMM [at] h:mma' : 'D MMM YYYY [at] h:mma');
};

// The gift link's visitors, as the gift link dialog says it: "142 visitors"
const giftVisitors = (count: number) => {
  if (count === 0) {
    return 'No visitors yet';
  }
  return `${formatNumber(count)} ${count === 1 ? 'visitor' : 'visitors'}`;
};

const ACCESS_LABELS: Record<string, string> = {
  public: 'Public',
  members: 'Members only',
  paid: 'Paid members only',
};

const accessLabel = (post: Post) => {
  if (post.visibility === 'tiers') {
    const names = ((post.tiers ?? []) as { name?: string }[])
      .map((tier) => tier.name)
      .filter(Boolean);
    return names.length > 0 ? names.join(', ') : 'Specific tiers';
  }
  return ACCESS_LABELS[post.visibility ?? 'public'] ?? post.visibility;
};

interface SidebarProps {
  post: Post;
  postId: string;
  showGiftLink: boolean;
  giftLinkVisits?: number;
  isGiftLinkLoading: boolean;
  giftToken?: string;
}

const Sidebar: React.FC<SidebarProps> = ({
  post,
  postId,
  showGiftLink,
  giftLinkVisits,
  isGiftLinkLoading,
  giftToken,
}) => {
  const { settings } = useAnalyticsData();
  const timezone = getSiteTimezone(settings);
  const { status, isNewsletterDataHidden, isEmailSent } = useEmailSendingStatusContext();
  const { data: newslettersData } = useBrowseNewsletters({ searchParams: { limit: '50' } });
  const hasSeveralNewsletters = (newslettersData?.newsletters?.length ?? 0) > 1;

  // 1. Sending: while a send is under way or has failed, as the status line
  // under the title showed it (post-analytics-email-sending-status.tsx)
  const sending = status?.sending;
  const showSending = Boolean(
    sending && (sending.status !== 'submitted' || isNewsletterDataHidden),
  );

  // 4. Details
  const authors = (post.authors ?? []).map((author) => author.name).filter(Boolean);
  const tags = ((post.tags ?? []) as { name?: string }[]).map((tag) => tag.name).filter(Boolean);
  const emailCount = post.email?.email_count ?? 0;
  // The date line says when; the line under it says who it was sent to, so
  // "sent" is said once: "Published 6 Dec" then "Sent to 451,540
  // subscribers", or for an email-only post "Sent 6 Dec" then "To 451,540
  // subscribers"
  const publishedVerb = post.email_only ? 'Sent' : 'Published';
  const audience = humanizeRecipientFilter(post.email?.recipient_filter ?? '');
  // One sentence: "Sent to 1,200 paid subscribers of Weekly". Free or paid
  // folds in as a word; the newsletter's name only when the site has several.
  // Any other audience (labels, tiers) goes on a grey line under it.
  const audienceWord =
    audience === 'Free subscribers' ? 'free ' : audience === 'Paid subscribers' ? 'paid ' : '';
  const sentTo = `${post.email_only ? 'To' : 'Sent to'} ${formatNumber(emailCount)} ${audienceWord}${
    emailCount === 1 ? 'subscriber' : 'subscribers'
  }${hasSeveralNewsletters && post.newsletter?.name ? ` of ${post.newsletter.name}` : ''}`;
  const otherAudience =
    audience && !['All subscribers', 'Free subscribers', 'Paid subscribers'].includes(audience)
      ? audience
      : null;

  // The gift link in words: "members-only", "paid-members-only"
  // Who the gift link lets readers skip becoming, worded without
  // "members-only" so the sentence never breaks at its hyphen
  const giftAudience = post.visibility === 'members' ? 'a member' : 'a paid member';

  const sections: { key: string; node: React.ReactNode }[] = [];

  if (showSending) {
    sections.push({
      key: 'sending',
      node: (
        <SidebarSection id="post-sending-heading" testId="post-sending" title="Sending">
          <PostAnalyticsEmailSendingStatus key={postId} />
        </SidebarSection>
      ),
    });
  }

  if (showGiftLink) {
    sections.push({
      key: 'gift-link',
      node: (
        <SidebarSection
          action={<GiftLinkMenu postId={postId} visibility={post.visibility} />}
          id="post-gift-link-heading"
          testId="gift-link-card"
          title="Gift this post"
        >
          {/* What a gift link does, in italic as member detail's Engagement
              description, then a separator, then how many have visited
              through it and Copy gift link (gift-link-actions.tsx, in place
              of the gift link dialog) */}
          <p className="-mt-3 text-base text-muted-foreground italic">
            Anyone with your gift link can read this post for free, without becoming {giftAudience}.
          </p>
          <Separator />
          <ul className="flex flex-col gap-2.5 text-md text-foreground">
            {isGiftLinkLoading ? (
              <li>
                <Skeleton className="w-2/3" />
              </li>
            ) : (
              <li data-testid="gift-link-card-visitors">{giftVisitors(giftLinkVisits ?? 0)}</li>
            )}
            <li className="pt-1">
              <CopyGiftLink
                postId={postId}
                postUrl={post.url}
                token={giftToken}
                visibility={post.visibility}
              />
            </li>
          </ul>
        </SidebarSection>
      ),
    });
  }

  // Details first, at the top of the column
  sections.unshift({
    key: 'details',
    node: (
      <SidebarSection id="post-details-heading" testId="post-details" title="Details">
        <Separator />
        {/* Plain lines, one fact each: who wrote it, when it went out, who
            it went to, who can read it, its tags, its address */}
        <ul className="flex flex-col gap-2.5 text-md text-foreground">
          {authors.length > 0 && <li>By {authors.join(', ')}</li>}
          {post.published_at && (
            <li>
              {publishedVerb} {formatWhen(post.published_at, timezone)}
            </li>
          )}
          {isEmailSent && emailCount > 0 && (
            <li>
              {sentTo}
              {otherAudience && (
                <span className="block text-muted-foreground">{otherAudience}</span>
              )}
            </li>
          )}
          {!post.email_only && <li>{accessLabel(post)}</li>}
          {tags.length > 0 && <li>Tagged {tags.join(', ')}</li>}
        </ul>
      </SidebarSection>
    ),
  });

  return (
    // Member detail's sidebar (members/detail/member-detail-sidebar.tsx): a
    // hairline down its left, 40px out. Sections 48px apart, no separators
    // between them
    <aside
      className="relative flex w-full shrink-0 flex-col gap-12 lg:w-80 lg:self-stretch lg:before:pointer-events-none lg:before:absolute lg:before:inset-y-0 lg:before:-left-10 lg:before:border-l lg:before:border-border lg:before:content-['']"
      data-testid="post-analytics-sidebar"
    >
      {sections.map(({ key, node }) => (
        <React.Fragment key={key}>{node}</React.Fragment>
      ))}
    </aside>
  );
};

export default Sidebar;
