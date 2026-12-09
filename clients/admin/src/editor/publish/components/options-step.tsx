import { Banner, Button } from '@tryghost/shade/components';
import { Stack, Text } from '@tryghost/shade/primitives';
import { LucideIcon, formatNumber } from '@tryghost/shade/utils';
import {
  getRecipientType,
  normalizeRecipientFilter,
} from '@tryghost/admin-x-framework/utils/recipient-filter';
import { useMembersCount } from '@tryghost/admin-x-framework/api/members';
import { useRefusedEntry } from '@/editor/refused-entry';
import { EDITOR_REQUEST_OPTIONS } from '@/editor/request-options';
import { useEmailSize } from '@/editor/use-email-size';
import { useState } from 'react';
import {
  publishAlreadySent,
  publishContinue,
  publishEmailSizeWarning,
  publishFlowOptions,
  publishLimitsError,
  publishSettingEmailRecipients,
  publishSettingPublishAt,
  publishSettingPublishType,
} from '@tryghost/test-data/selectors/editor';
import { EmailRecipientsOptions } from './email-recipients-options';
import { PublishAtOptions } from './publish-at-options';
import { LimitMessage } from './limit-message';
import { PublishSetting, PublishSettingNote } from './publish-setting';
import { PublishTypeOptions } from './publish-type-options';
import { recipientsRowLabel, relativeTime } from '@/editor/publish/publish-copy';
import type {
  NewsletterInput,
  PublishOptionsState,
  PublishType,
} from '@/editor/publish/publish-options';
import type { PublishFlowPost } from '@/editor/publish/flow-post';
import { feedSummary, usePodcastState } from '@/podcasts/store';

type Section = 'publishType' | 'emailRecipients' | 'podcastFeed' | 'publishAt';

export interface OptionsStepProps {
  post: PublishFlowPost;
  state: PublishOptionsState;
  timezone: string;
  /** True when the site turned newsletters or members off; hides the historic send row. */
  emailDisabledInSettings: boolean;
  /** The limit checks can demote the publish type, so review waits for them. */
  limitsChecked: boolean;
  /** A failed limit read keeps Continue disabled and offers a retry. */
  limitsFailure: string | null;
  onSetPublishType: (publishType: PublishType) => void;
  onSetNewsletter: (newsletter: NewsletterInput | null) => void;
  onSetRecipientFilter: (filter: string | null) => void;
  onToggleScheduled: (isScheduled: boolean) => void;
  onSetScheduledAt: (date: Date) => void;
  onContinue: () => void;
  onRetryLimits: () => void;
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function RecipientsRowTitle({ state }: { state: PublishOptionsState }) {
  const { count } = useMembersCount(state.fullRecipientFilter, {
    requestOptions: EDITOR_REQUEST_OPTIONS,
  });

  if (!state.recipientFilter) {
    return <>Not sent as newsletter</>;
  }

  return (
    <>
      {recipientsRowLabel({
        recipientType: getRecipientType(state.recipientFilter),
        count,
        newsletterName: state.onlyDefaultNewsletter ? null : (state.newsletter?.name ?? null),
      })}
    </>
  );
}

function EmailSizeNote({ post }: { post: PublishFlowPost }) {
  const emailSize = useEmailSize(post);

  if (!emailSize?.overLimit) {
    return null;
  }

  return (
    <Banner className="mb-4" data-testid={publishEmailSizeWarning} variant="warning">
      <Stack gap="xs">
        <Text weight="semibold">
          This email is <span className="text-state-warning">{emailSize.sizeKb}kB</span>
        </Text>
        <Text size="sm" tone="secondary">
          Email newsletters may get clipped in the inbox behind a “View entire message” link when
          they’re over 100kB.
        </Text>
      </Stack>
    </Banner>
  );
}

export function OptionsStep({
  post,
  state,
  timezone,
  emailDisabledInSettings,
  limitsChecked,
  limitsFailure,
  onSetPublishType,
  onSetNewsletter,
  onSetRecipientFilter,
  onToggleScheduled,
  onSetScheduledAt,
  onContinue,
  onRetryLimits,
}: OptionsStepProps) {
  const [openSection, setOpenSection] = useState<Section | null>(null);
  // PROTOTYPE: the podcast feed as a third destination.
  const podcast = usePodcastState();
  const isEpisode = podcast.episodeShowId !== null && post.displayName === 'post';
  const gated = !!post.visibility && post.visibility !== 'public';
  // A schedule typed but refused keeps the writer here rather than reviewing the time held.
  const refusedEntry = useRefusedEntry();
  const toggle = (section: Section) => () =>
    setOpenSection((current) => (current === section ? null : section));

  const publishBlocked = state.publishBlock !== null;
  const selectedType = state.publishTypeOptions.find(
    (option) => option.value === state.publishType,
  );
  const historicEmail = post.email;
  const historicRecipientType = getRecipientType(normalizeRecipientFilter(post.emailSegment));

  return (
    <Stack data-testid={publishFlowOptions} gap="xl">
      <Stack gap="none">
        <Text
          as="h2"
          className="text-5xl leading-tighter tracking-tight text-publish-accent"
          weight="bold"
        >
          Ready, set, publish.
        </Text>
        <Text as="h2" className="text-5xl leading-tighter tracking-tight" weight="bold">
          Share it with the world.
        </Text>
      </Stack>

      {limitsFailure ? (
        <Banner data-testid={publishLimitsError} role="alert" variant="destructive">
          <Stack align="start" gap="sm">
            <Text>{limitsFailure}</Text>
            <Button size="sm" variant="outline" onClick={onRetryLimits}>
              Try again
            </Button>
          </Stack>
        </Banner>
      ) : null}

      <Stack gap="none">
        <PublishSetting
          disabled={state.emailUnavailable || publishBlocked}
          footer={state.willEmail ? <EmailSizeNote post={post} /> : null}
          icon={<LucideIcon.Send className="size-4" />}
          open={openSection === 'publishType'}
          testId={publishSettingPublishType}
          title={
            state.emailUnavailable || publishBlocked
              ? 'Publish on site'
              : (selectedType?.display ?? 'Publish')
          }
          onToggle={toggle('publishType')}
        >
          <PublishTypeOptions state={state} onChange={onSetPublishType} />
        </PublishSetting>

        {state.publishBlock ? (
          <PublishSettingNote>
            <LimitMessage parts={state.publishBlock.parts} />
          </PublishSettingNote>
        ) : null}

        {state.emailUnavailable ? null : (
          <PublishSetting
            disabled={state.publishType === 'publish' || publishBlocked}
            icon={<LucideIcon.Users className="size-4" />}
            open={openSection === 'emailRecipients'}
            testId={publishSettingEmailRecipients}
            title={
              state.publishType === 'publish' || publishBlocked ? (
                'Not sent as newsletter'
              ) : (
                <RecipientsRowTitle state={state} />
              )
            }
            onToggle={toggle('emailRecipients')}
          >
            <EmailRecipientsOptions
              state={state}
              onSetNewsletter={onSetNewsletter}
              onSetRecipientFilter={onSetRecipientFilter}
            />
          </PublishSetting>
        )}

        {state.missingRecipients && !publishBlocked ? (
          <PublishSettingNote>
            {state.publishType === 'send'
              ? 'Choose at least one recipient to send this email.'
              : 'No recipients are selected, so this post will be published without being emailed.'}
          </PublishSettingNote>
        ) : null}

        {historicEmail && !emailDisabledInSettings ? (
          <PublishSetting
            icon={<LucideIcon.Users className="size-4" />}
            testId={publishAlreadySent}
            title={[
              historicEmail.status === 'failed' ? 'Retry sending to' : 'Already sent to',
              formatNumber(historicEmail.email_count ?? 0),
              // The segment word is dropped for "all", as in the row above it.
              historicRecipientType === 'all' || historicRecipientType === 'none'
                ? null
                : historicRecipientType,
              historicEmail.email_count === 1 ? 'subscriber' : 'subscribers',
              state.onlyDefaultNewsletter || !post.newsletterName
                ? null
                : `of ${post.newsletterName}`,
            ]
              .filter(Boolean)
              .join(' ')}
            disabled
          />
        ) : null}

        {isEpisode ? (
          <PublishSetting
            icon={<LucideIcon.Podcast className="size-4" />}
            open={openSection === 'podcastFeed'}
            testId="publish-setting-podcast-feed"
            title={
              <>
                Episode {podcast.episodeNumber} of {podcast.show.name}
                <span className="font-normal text-text-secondary">
                  {' · '}
                  {gated ? 'private feed' : 'public feed'}
                </span>
              </>
            }
            onToggle={toggle('podcastFeed')}
          >
            <Stack gap="sm">
              <Text size="sm">{feedSummary(post.visibility, podcast.previewMinutes)}.</Text>
              <Text size="sm" tone="secondary">
                {gated
                  ? 'Members who have added their private feed get the full episode in their podcast app. Everyone else gets the preview and a link to subscribe.'
                  : 'Everyone following the show in Apple Podcasts, Spotify or any other app gets the full episode.'}
              </Text>
            </Stack>
          </PublishSetting>
        ) : null}

        <PublishSetting
          disabled={publishBlocked}
          icon={<LucideIcon.Clock className="size-4" />}
          open={openSection === 'publishAt'}
          testId={publishSettingPublishAt}
          title={state.isScheduled ? capitalize(relativeTime(state.scheduledAt)) : 'Right now'}
          onToggle={toggle('publishAt')}
        >
          <PublishAtOptions
            state={state}
            timezone={timezone}
            onRefusalChange={refusedEntry.report}
            onSetScheduledAt={onSetScheduledAt}
            onToggleScheduled={onToggleScheduled}
          />
        </PublishSetting>
      </Stack>

      {publishBlocked ? null : (
        <div>
          <Button
            data-testid={publishContinue}
            disabled={!limitsChecked || !state.canPublish}
            size="lg"
            onClick={() => {
              if (!refusedEntry.hold()) {
                onContinue();
              }
            }}
          >
            Continue, final review &rarr;
          </Button>
        </div>
      )}
    </Stack>
  );
}
