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
import type { PostResource } from '@/posts/list/post-resource';
import type { PostListRowEmailStatusState } from './post-list-row-email-status-state';
import type { ReactNode } from 'react';

type EditorialPostContentProps = {
  post: PostListItem;
  resource: PostResource;
  timezone?: string;
  title: ReactNode;
  presence: ReactNode;
  metrics: ReactNode;
  emailSendingState: PostListRowEmailStatusState;
};

function publicationLabel(post: PostListItem, resource: PostResource, sending: boolean) {
  if (resource === 'pages') {
    return getPostStatusLabel(post, resource);
  }
  if (didPostEmailFail(post)) {
    return 'Email failed';
  }
  if (post.status !== 'published' && post.status !== 'sent') {
    return getPostStatusLabel(post);
  }
  if (post.status === 'sent' || post.email_only) {
    return sending ? 'Sending' : 'Sent';
  }
  return post.email && !sending ? 'Published & sent' : 'Published';
}

export function EditorialPostContent({
  post,
  resource,
  timezone,
  title,
  presence,
  metrics,
  emailSendingState,
}: EditorialPostContentProps) {
  const author = getPostAuthorNames(post);
  const tag = post.primary_tag?.name;
  const label = publicationLabel(post, resource, emailSendingState.status === 'sending');
  const live = post.status === 'published' || post.status === 'sent';

  return (
    <div className="font-sans">
      <Grid
        align="center"
        className={cn(
          '[--photo-height:calc(48px_+_36*var(--list-row-step))] [--photo-width:calc(72px_+_12*var(--list-row-step))]',
          // Give wrapped titles the space around the image before growing the row.
          'min-h-[calc(68px_+_48*var(--list-row-step))] cursor-pointer gap-x-4 gap-y-3 py-2 @[560px]:gap-x-3 @[840px]:gap-x-4 @[1020px]:gap-x-6',
          post.feature_image && '@max-[560px]:grid-cols-[minmax(0,1fr)_var(--photo-width)]',
          '@[560px]:grid-cols-[minmax(0,1fr)_auto_var(--photo-width)]',
          '@[660px]:[--date:128px] @[660px]:[--stats:248px]',
          '@[840px]:[--stats:296px]',
          '@[1020px]:[--stats:348px] @[1140px]:[--date:144px]',
          '@[660px]:grid-cols-[var(--date)_minmax(0,1fr)_var(--stats)_var(--photo-width)]',
        )}
        gap="none"
      >
        {/* Align each column to the title's first baseline, even when it wraps. */}
        <Grid
          align="baseline"
          className="min-w-0 @max-[660px]:contents @[660px]:col-span-3 @[660px]:row-start-1 @[660px]:grid-cols-subgrid @[660px]:gap-x-[inherit]"
          gap="none"
        >
          <Inline
            align="start"
            className="text-[11px] leading-4 font-[510] tracking-wide text-muted-foreground uppercase @max-[660px]:-mb-1.5 @[660px]:flex-col @[660px]:gap-2"
            gap="sm"
            wrap
          >
            <span
              className={cn(
                didPostEmailFail(post, resource) && 'text-state-danger',
                post.status === 'draft' &&
                  'text-pink group-data-[selected=true]:text-[color:color-mix(in_oklab,var(--color-pink-500)_65%,var(--foreground))]',
                post.status === 'scheduled' && 'text-state-info',
              )}
            >
              {label}
            </span>
            <PostListDate post={post} timezone={timezone} />
          </Inline>
          <Stack
            className={cn(
              'min-w-0 gap-[calc(6px_-_var(--list-row-step))] @max-[660px]:col-start-1',
              !live && '@[660px]:col-span-2',
            )}
            gap="none"
          >
            <Inline align="baseline" gap="sm">
              {/* Offset the star and the 8px gap into the date gutter. On narrow
                  rows the date moves above the title, so the star follows the text. */}
              {post.featured && (
                <LucideIcon.Star
                  aria-label="Featured"
                  className="mt-1 size-3.5 shrink-0 self-start fill-current text-muted-foreground @max-[660px]:order-last @[660px]:-ms-5.5"
                  data-testid="post-featured"
                />
              )}
              <h3 className="min-w-0 text-[length:calc(1.6rem_+_2*var(--list-row-step))] leading-[1.3] font-medium tracking-[-0.025em] text-pretty [overflow-wrap:anywhere]">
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
          {live && (
            <div className="min-w-0 empty:hidden @max-[560px]:col-span-full @[560px]:@max-[660px]:col-start-2 @[560px]:@max-[660px]:row-[1/3] @[560px]:@max-[660px]:w-[248px] @[660px]:-my-2 @[660px]:mr-2 @[840px]:mr-3 @[1020px]:mr-4">
              {metrics}
            </div>
          )}
        </Grid>
        {post.feature_image && (
          <img
            alt=""
            className="col-start-2 row-start-1 h-(--photo-height) w-(--photo-width) rounded-[2px] bg-muted object-cover @max-[660px]:row-[1/3] @[560px]:col-start-3 @[660px]:col-start-4"
            loading="lazy"
            src={post.feature_image}
          />
        )}
      </Grid>
    </div>
  );
}
