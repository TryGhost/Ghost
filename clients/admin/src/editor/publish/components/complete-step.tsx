import { Button } from '@tryghost/shade/components';
import { Inline, Stack, Text } from '@tryghost/shade/primitives';
import { formatNumber, LucideIcon } from '@tryghost/shade/utils';
import { getRecipientType } from '@tryghost/admin-x-framework/utils/recipient-filter';
import { useMembersCount } from '@tryghost/admin-x-framework/api/members';
import { EDITOR_REQUEST_OPTIONS } from '@/editor/request-options';
import {
  publishBackToDashboard,
  publishFlowComplete,
  publishRevertToDraft,
} from '@tryghost/test-data/selectors/editor';
import { PostBookmark } from './post-bookmark';
import {
  formatScheduledCompletion,
  formatSiteDateTime,
  recipientsConfirmLabel,
} from '@/editor/publish/publish-copy';
import type { PublishFlowPost } from '@/editor/publish/flow-post';
import type { PublishFlow } from '@/editor/publish/use-publish-flow';
import type { PublishOptionsState } from '@/editor/publish/publish-options';
import { feedSummary, usePodcastState } from '@/podcasts/store';

export interface CompleteStepProps {
  post: PublishFlowPost;
  state: PublishOptionsState;
  captured: PublishFlow['captured'];
  timezone: string;
  siteTitle?: string;
  /** Published-post total including this one; null for pages, schedules and email-only. */
  postCount: number | null;
  /** When the publish landed, standing in for the publish time the server stamped. */
  completedAt: string | null;
  onRevertToDraft?: () => void;
}

function RevertToDraft({ onRevertToDraft }: { onRevertToDraft?: () => void }) {
  if (!onRevertToDraft) {
    return null;
  }

  return (
    <Stack gap="md">
      <Text size="lg">Need to make a change?</Text>
      <Inline>
        <Button
          className="h-auto min-h-11 max-w-full px-5 py-2 whitespace-normal"
          data-testid={publishRevertToDraft}
          size="lg"
          variant="secondary"
          onClick={onRevertToDraft}
        >
          Unschedule and revert to draft &rarr;
        </Button>
      </Inline>
    </Stack>
  );
}

export function CompleteStep({
  post,
  state,
  captured,
  timezone,
  siteTitle,
  postCount,
  completedAt,
  onRevertToDraft,
}: CompleteStepProps) {
  const { count } = useMembersCount(state.fullRecipientFilter, {
    requestOptions: EDITOR_REQUEST_OPTIONS,
  });
  const podcast = usePodcastState();
  const isEpisode = podcast.episodeShowId !== null && post.displayName === 'post';
  let memberViewUrl = '/#/portal/account';
  try {
    memberViewUrl = `${new URL(post.url ?? '').origin}/#/portal/account`;
  } catch {
    // no site URL yet
  }
  const emailOnly = captured.willOnlyEmail;
  // A schedule publishes at the chosen time; anything else just published.
  const publishedAt = captured.isScheduled
    ? state.scheduledAt
    : (completedAt ?? post.publishedAt ?? state.scheduledAt);

  const deliveryVerb = emailOnly ? 'sent' : captured.willEmail ? 'published and sent' : 'published';

  return (
    <Stack data-testid={publishFlowComplete} gap="xl">
      <Text as="h2" className="text-5xl leading-tighter tracking-tight" weight="bold">
        {captured.isScheduled ? (
          <>
            <span className="block text-publish-accent">All set!</span> Your{' '}
            {emailOnly ? 'email' : post.displayName} will be {deliveryVerb}{' '}
            {formatScheduledCompletion(publishedAt, timezone)}.
          </>
        ) : (
          <>
            <span className="block text-publish-accent">Boom. It’s out there. </span>
            {emailOnly ? (
              'Your email has been sent.'
            ) : post.displayName === 'post' && postCount ? (
              <>
                That’s {formatNumber(postCount)} {postCount === 1 ? 'post' : 'posts'} published,
                keep going!
              </>
            ) : (
              <>Your {post.displayName} has been published.</>
            )}
          </>
        )}
      </Text>

      {emailOnly ? (
        <Stack gap="xl">
          <Text className="text-pretty" size="lg">
            Your post {captured.isScheduled ? 'will be' : 'was'} sent to{' '}
            <strong>
              {recipientsConfirmLabel({
                recipientType: getRecipientType(state.recipientFilter),
                count,
              })}
            </strong>
            {state.onlyDefaultNewsletter ? null : (
              <>
                {' '}
                of <strong>{state.newsletter?.name}</strong>
              </>
            )}{' '}
            on {formatSiteDateTime(publishedAt, timezone)}.
          </Text>
          {captured.isScheduled ? <RevertToDraft onRevertToDraft={onRevertToDraft} /> : null}
        </Stack>
      ) : (
        <Stack gap="xl">
          <PostBookmark post={post} siteTitle={siteTitle} />
          {isEpisode ? (
            <Inline
              align="center"
              className="rounded-md border border-border-default p-4"
              gap="md"
              justify="between"
            >
              <Inline align="center" gap="md">
                <LucideIcon.Podcast className="size-5 shrink-0" />
                <Stack gap="none">
                  <Text weight="semibold">
                    Episode {podcast.episodeNumber} {captured.isScheduled ? 'will go' : 'is'} on{' '}
                    {podcast.show.name}
                  </Text>
                  <Text size="sm" tone="secondary">
                    {feedSummary(post.visibility, podcast.previewMinutes)}
                  </Text>
                </Stack>
              </Inline>
              <Button variant="outline" asChild>
                <a href={memberViewUrl} rel="noreferrer" target="_blank">
                  See member view
                  <LucideIcon.ArrowUpRight />
                </a>
              </Button>
            </Inline>
          ) : null}
          {captured.isScheduled ? (
            <RevertToDraft onRevertToDraft={onRevertToDraft} />
          ) : (
            <Inline>
              <Button className="px-5" size="lg" variant="secondary" asChild>
                <a data-testid={publishBackToDashboard} href="#/analytics">
                  <LucideIcon.ArrowLeft />
                  Back to dashboard
                </a>
              </Button>
            </Inline>
          )}
        </Stack>
      )}
    </Stack>
  );
}
