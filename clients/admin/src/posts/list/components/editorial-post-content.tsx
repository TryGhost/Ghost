import { Grid, Inline, Stack } from '@tryghost/shade/primitives';
import { cn, LucideIcon } from '@tryghost/shade/utils';
import { PostListDate } from './post-list-date';
import { EmailSendingStatusLine } from '@/posts/email-sending-status/email-sending-status-line';
import {
  didPostEmailFail,
  getPostAuthorNames,
  getPostStatusLabel,
} from '@/posts/list/post-row-copy';
import type { PostListItem } from '@/posts/list/hooks/use-posts-list';
import type { PostListRowEmailStatusState } from './post-list-row-email-status-state';
import type { ReactNode } from 'react';

type EditorialPostContentProps = {
  post: PostListItem;
  timezone?: string;
  title: ReactNode;
  presence: ReactNode;
  metrics: ReactNode;
  emailSendingState: PostListRowEmailStatusState;
};

function publicationLabel(post: PostListItem) {
  if (didPostEmailFail(post)) {
    return 'Email failed';
  }
  if (post.status !== 'published' && post.status !== 'sent') {
    return getPostStatusLabel(post);
  }
  if (post.status === 'sent' || post.email_only) {
    return 'Email only';
  }
  return post.email ? null : 'Web only';
}

export function EditorialPostContent({
  post,
  timezone,
  title,
  presence,
  metrics,
  emailSendingState,
}: EditorialPostContentProps) {
  const author = getPostAuthorNames(post);
  const tag = post.primary_tag?.name;
  const label = publicationLabel(post);
  const live = post.status === 'published' || post.status === 'sent';

  return (
    <div className="@container font-sans">
      <Grid
        align="center"
        className={cn(
          'cursor-pointer gap-x-4 gap-y-3 p-2 sm:p-4 @[660px]:gap-x-3 @[840px]:gap-x-4 @[1020px]:gap-x-6',
          '@[660px]:[--date:96px] @[660px]:[--photo:72px] @[660px]:[--stats:248px]',
          '@[840px]:[--date:108px] @[840px]:[--photo:84px] @[840px]:[--stats:296px]',
          '@[1020px]:[--date:128px] @[1020px]:[--stats:348px] @[1140px]:[--date:144px]',
          '@[660px]:grid-cols-[var(--date)_minmax(0,1fr)_var(--stats)_var(--photo)] @[660px]:grid-rows-[minmax(var(--photo),auto)]',
          post.feature_image && '@max-[660px]:grid-cols-[minmax(0,1fr)_68px]',
        )}
        gap="none"
      >
        <Grid
          align="baseline"
          className={cn(
            'min-w-0 @max-[660px]:contents @[660px]:col-start-1 @[660px]:row-start-1 @[660px]:grid-cols-[var(--date)_minmax(0,1fr)] @[660px]:gap-x-[inherit]',
            live ? '@[660px]:col-end-3' : '@[660px]:col-end-4',
          )}
          gap="none"
        >
          <Inline
            align="start"
            className="text-[11px] leading-4 font-[510] tracking-wide text-muted-foreground uppercase @max-[660px]:-mb-1.5 @[660px]:flex-col @[660px]:gap-1"
            gap="sm"
            wrap
          >
            {label ? (
              <span
                className={cn(
                  didPostEmailFail(post) && 'text-state-danger',
                  post.status === 'draft' && 'text-pink',
                  post.status === 'scheduled' && 'text-state-info',
                )}
              >
                {label}
              </span>
            ) : (
              <span className="sr-only">
                {emailSendingState.status === 'sending' ? 'Published' : getPostStatusLabel(post)}
              </span>
            )}
            <PostListDate post={post} timezone={timezone} />
          </Inline>
          <Stack className="min-w-0 gap-1.5" gap="none">
            <Inline align="baseline" gap="sm">
              {post.featured && (
                <LucideIcon.Star
                  aria-label="Featured"
                  className="mt-1 size-4 shrink-0 self-start fill-state-warning-fill text-state-warning-fill"
                  data-testid="post-featured"
                />
              )}
              <h3 className="min-w-0 text-[17px] leading-[1.16] font-medium tracking-[-0.025em] text-pretty [overflow-wrap:anywhere] @[620px]:text-[18px]">
                {title}
              </h3>
              {presence}
            </Inline>
            {(author || tag || emailSendingState.status === 'sending') && (
              <Inline
                className="min-w-0 text-[13px] leading-[1.4] tracking-[-0.01em] text-muted-foreground @max-[660px]:flex-wrap"
                gap="none"
              >
                {(author || tag) && (
                  <span className="min-w-0 [overflow-wrap:anywhere] text-foreground/60 italic">
                    {author && (
                      <>
                        By <span className="text-foreground/85">{author}</span>
                      </>
                    )}
                    {tag && (
                      <>
                        {author && ' in '}
                        {tag}
                      </>
                    )}
                  </span>
                )}
                {emailSendingState.status === 'sending' && (
                  <Inline className="min-w-0 @max-[660px]:basis-full" gap="none">
                    {(author || tag) && (
                      <span className="mx-1.5 @max-[660px]:hidden" aria-hidden>
                        ·
                      </span>
                    )}
                    <EmailSendingStatusLine announce={false} line={emailSendingState.line} />
                  </Inline>
                )}
              </Inline>
            )}
          </Stack>
        </Grid>
        {post.feature_image && (
          <img
            alt=""
            className="col-start-2 row-start-1 size-[68px] rounded-sm bg-muted object-cover @max-[660px]:row-[1/3] @[660px]:col-start-4 @[660px]:size-[var(--photo)]"
            loading="lazy"
            src={post.feature_image}
          />
        )}
        {live && (
          <div className="min-w-0 empty:hidden @max-[660px]:col-span-full @[660px]:col-start-3 @[660px]:row-start-1 @[660px]:mr-2 @[840px]:mr-3 @[1020px]:mr-4">
            {metrics}
          </div>
        )}
      </Grid>
    </div>
  );
}
