import EmailAnalyticsGiftFetchLatestJob from '../email-analytics/jobs/email-analytics-gift-fetch-latest-job';
import EmailAnalyticsAutomationFetchLatestJob from '../email-analytics/jobs/email-analytics-automation-fetch-latest-job';
import EmailAnalyticsFetchLatestJob from '../email-analytics/jobs/email-analytics-fetch-latest-job';
import type { EmailAnalyticsServiceWrapper } from '../email-analytics/email-analytics-service-wrapper';
import { JobsService } from './jobs-service';
import type { JobHandlingOptions } from './jobs-service';
import type { GiftService } from '../gifts/gift-service';
import CleanTokensJob from '../members/jobs/clean-tokens-job';
import CleanExpiredCompedJob from '../members/jobs/clean-expired-comped-job';
import CleanGiftsJob from '../gifts/jobs/clean-gifts-job';
import SendGiftRemindersJob from '../gifts/jobs/send-gift-reminders-job';
import CleanPendingCheckoutsJob from '../stripe/jobs/clean-pending-checkouts-job';
import type { PendingCheckoutRepository } from '../stripe/pending-checkouts/repository';
import type ExternalMediaInliner from '../media-inliner/external-media-inliner';
import ExternalMediaInlinerJob from '../media-inliner/external-media-inliner-job';
import ContentCSVImportJob from '../content-import/jobs/content-csv-import-job';
import ContentImportJob from '../../data/importer/jobs/content-import-job';
import MembersImportJob from '../members/jobs/members-import-job';
import UpdateCheckJob from '../update-check/jobs/update-check-job';
import TinybirdSyncJob from '../tinybird-sync/jobs/tinybird-sync-job';
import type MentionController from '../mentions/mention-controller';
import type MentionSendingService from '../mentions/mention-sending-service';
import ProcessWebmentionJob from '../mentions/process-webmention-job';
import SendWebmentionsJob from '../mentions/send-webmentions-job';
import type EmailService from '../email-service/email-service';
import SendEmailJob from '../email-service/jobs/send-email-job';
import CheckSigningKeysJob from '../signing-keys/check-signing-keys-job';
import type { SigningKeyService } from '../signing-keys/signing-key-service';
import ClearExpiredAuthRowsJob from '../../auth/better-auth/clear-expired-auth-rows-job';
import { SegmentEnteredCheckJob } from '../automations/jobs/segment-entered-check-job';

// Webmention processing fetches external pages and is triggered by
// unauthenticated requests, so webmention jobs run in their own lane where a
// flood cannot occupy the shared workers. The concurrency matches the old
// dedicated mentions job queue. Every webmention job type must register with
// this shared declaration so none can declare the queue with a different
// concurrency.
const WEBMENTIONS_QUEUE: JobHandlingOptions = { queue: 'webmentions', concurrency: 3 };

// Keep newsletter sends independent of imports and other shared work. Two sends
// can progress at once, each with its own two batch workers, so a long send or
// retry does not hold up every other newsletter.
const EMAIL_QUEUE: JobHandlingOptions = { queue: 'email', concurrency: 2 };

interface RegisterJobHandlersDependencies {
  jobsService: JobsService;
  gifts: Pick<EmailAnalyticsServiceWrapper, 'startFetch'>;
  automations: {
    enterMembersIntoSegmentAutomations(): Promise<void>;
  };
  automationAnalytics: Pick<EmailAnalyticsServiceWrapper, 'startFetch'>;
  newsletters: Pick<EmailAnalyticsServiceWrapper, 'startFetch'>;
  memberJobs: {
    cleanTokens(): Promise<number>;
    cleanExpiredComped(): Promise<unknown>;
  };
  giftService: GiftService;
  pendingCheckouts: Pick<PendingCheckoutRepository, 'cleanUp'>;
  mediaInliner: ExternalMediaInliner;
  mentionsController: MentionController;
  mentionsSendingService: MentionSendingService;
  membersService: {
    handleImportJob(job: MembersImportJob): Promise<void>;
  };
  emailService: EmailService;
  siteImporter: {
    executeImport(job: ContentImportJob): Promise<unknown>;
  };
  tinybirdSync: {
    sync(): Promise<void>;
  };
  contentImport: {
    handleJob(job: ContentCSVImportJob): Promise<void>;
  };
  updateCheck: (options: { rethrowErrors: boolean }) => Promise<void>;
  signingKeys: Pick<SigningKeyService, 'check'>;
  authCleanup: {
    clearExpired(): Promise<void>;
  };
}

export default function registerJobHandlers({
  jobsService,
  gifts,
  automations,
  automationAnalytics,
  newsletters,
  memberJobs,
  giftService,
  pendingCheckouts,
  mediaInliner,
  mentionsController,
  mentionsSendingService,
  membersService,
  emailService,
  siteImporter,
  tinybirdSync,
  contentImport,
  updateCheck,
  signingKeys,
  authCleanup,
}: RegisterJobHandlersDependencies): void {
  // Each email analytics pipeline fetches on its own five-minute tick and the
  // wrapper skips a tick while its previous fetch is still running. The second
  // slot lets an overlapping tick reach that guard and be skipped straight away
  // instead of queueing behind the running fetch and firing late.
  for (const [JobClass, pipeline] of [
    [EmailAnalyticsFetchLatestJob, newsletters],
    [EmailAnalyticsAutomationFetchLatestJob, automationAnalytics],
    [EmailAnalyticsGiftFetchLatestJob, gifts],
  ] as const) {
    jobsService.handle(JobClass, () => pipeline.startFetch(), {
      queue: JobClass.type,
      concurrency: 2,
    });
  }

  jobsService.handle(CleanTokensJob, async () => {
    await memberJobs.cleanTokens();
  });

  jobsService.handle(CleanExpiredCompedJob, async () => {
    await memberJobs.cleanExpiredComped();
  });

  jobsService.handle(CleanGiftsJob, async () => {
    await giftService.cleanup();
  });

  jobsService.handle(SendGiftRemindersJob, async () => {
    await giftService.processReminders();
  });

  jobsService.handle(CleanPendingCheckoutsJob, async () => {
    await pendingCheckouts.cleanUp();
  });

  jobsService.handle(ExternalMediaInlinerJob, async (job) => {
    await mediaInliner.inline(job.domains);
  });

  jobsService.handle(ContentCSVImportJob, async (job) => {
    await contentImport.handleJob(job);
  });

  jobsService.handle(ContentImportJob, async (job) => {
    await siteImporter.executeImport(job);
  });

  jobsService.handle(MembersImportJob, async (job) => {
    await membersService.handleImportJob(job);
  });

  jobsService.handle(UpdateCheckJob, async () => {
    await updateCheck({ rethrowErrors: true });
  });

  jobsService.handle(CheckSigningKeysJob, async () => {
    await signingKeys.check();
  });

  jobsService.handle(ClearExpiredAuthRowsJob, async () => {
    await authCleanup.clearExpired();
  });

  jobsService.handle(
    ProcessWebmentionJob,
    async (job) => {
      await mentionsController.processWebmention(job);
    },
    WEBMENTIONS_QUEUE,
  );

  jobsService.handle(
    SendWebmentionsJob,
    async (job) => {
      await mentionsSendingService.sendWebmentions(job);
    },
    WEBMENTIONS_QUEUE,
  );

  jobsService.handle(
    SendEmailJob,
    async (job) => emailService.handleSendEmailJob(job),
    EMAIL_QUEUE,
  );

  // A check reads every member of every segment with an active automation, so checks run one
  // at a time, away from the shared workers.
  jobsService.handle(
    SegmentEnteredCheckJob,
    async () => {
      await automations.enterMembersIntoSegmentAutomations();
    },
    { queue: SegmentEnteredCheckJob.type, concurrency: 1 },
  );

  jobsService.handle(
    TinybirdSyncJob,
    async () => {
      await tinybirdSync.sync();
    },
    { queue: TinybirdSyncJob.type, concurrency: 1 },
  );
}
