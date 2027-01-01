import type { SchedulerAdapter } from '@tryghost/adapter-base-scheduling';
import assert from 'node:assert/strict';
import { LRUCache } from 'lru-cache';
import type { InternalKeys } from '../internal-keys';
import type { SegmentsService } from '../segments/service';
import type DomainEvents from '@tryghost/domain-events';
import { setImmediate as flushEventLoop } from 'node:timers/promises';
import { oneAtATime, SoonestTimer } from '#support/async';
import { buildSignedJob } from '../../adapters/scheduling/build-signed-job';
import type { SchedulingAdapter } from '../../adapters/scheduling/error-capture';
import { SignedFlushScheduler } from '../../adapters/scheduling/signed-flush-scheduler';
import type { JobsService } from '../jobs-service/jobs-service';
import { getSchedulerIdempotencyKey } from '../../adapters/scheduling/get-scheduler-idempotency-key';
import type { Automation } from './automations-repository';
import * as automationsApi from './automations-api';
import { MAX_AUTOMATIONS } from './constants';
import { poll } from './poll';
import { getNextSegmentEnteredCheckTime, getSchedulerPollTime } from './scheduler-poll-time';
import { SegmentEnteredCheckJob } from './jobs/segment-entered-check-job';
import logging from '@tryghost/logging';
import { LabelAddedToMembersEvent } from '../../../shared/events/label-added-to-members-event';
// @ts-expect-error This module currently lacks type definitions.
import emailAnalyticsJobs from '../email-analytics/jobs';
import { StartAutomationsPollEvent } from './events/start-automations-poll-event';
import { welcomeEmailAutomationPoll } from './welcome-email-automation-poll';
import memberWelcomeEmails from '../member-welcome-emails';
import { MAX_CACHED_SCHEDULER_POLL_TIMES } from './constants';

type AutomationsServiceOptions = {
  apiUrl: string;
  domainEvents: Pick<typeof DomainEvents, 'dispatch' | 'subscribe'>;
  internalKeys: InternalKeys;
  jobsService: Pick<JobsService, 'dispatch'>;
  schedulerAdapter: SchedulerAdapter & Pick<SchedulingAdapter, 'dedupesByIdempotencyKey'>;
  segments: Pick<SegmentsService, 'members' | 'hasMember'>;
  siteUuid: unknown;
  isEmailVerificationRequired: () => Promise<boolean>;
};

const scheduleAutomationEmailAnalyticsJob = () =>
  emailAnalyticsJobs.scheduleRecurringAutomationsJob(true);

const recordSuccessfulPoll = (cache: Set<number>, time: number): void => {
  // Move the time to the end.
  cache.delete(time);
  cache.add(time);

  // Remove times in the past.
  const now = Date.now();
  for (const existingTime of cache) {
    if (existingTime < now) {
      cache.delete(existingTime);
    }
  }

  // Remove old times so the cache doesn't get too big.
  if (cache.size > MAX_CACHED_SCHEDULER_POLL_TIMES) {
    const oldest = cache.values().next();
    if (!oldest.done) {
      cache.delete(oldest.value);
    }
  }
};

export class AutomationsService {
  #enqueuePollAt: undefined | ((date: Readonly<Date>) => Promise<void>);
  #pollsScheduledAtCache = new Set<number>();
  #segments: undefined | AutomationsServiceOptions['segments'];
  #jobsService: undefined | AutomationsServiceOptions['jobsService'];
  #segmentEnteredCheckScheduler: undefined | SignedFlushScheduler;
  #getNextSegmentEnteredCheckTime: undefined | (() => Date);

  init({
    domainEvents,
    apiUrl,
    schedulerAdapter,
    internalKeys,
    jobsService,
    segments,
    siteUuid,
    isEmailVerificationRequired,
  }: AutomationsServiceOptions): void {
    const isInitialized = Boolean(this.#enqueuePollAt);
    if (isInitialized) {
      return;
    }

    // If we don't get a valid site UUID for some reason, compute jitter with the API URL.
    const siteIdentifier = typeof siteUuid === 'string' && siteUuid.length ? siteUuid : apiUrl;
    const enqueuePollNow = () => domainEvents.dispatch(StartAutomationsPollEvent.create());

    const soonestTimer = new SoonestTimer(enqueuePollNow);

    /**
     * Enqueue an automations poll at a given time.
     *
     * If the poll is in the future, we schedule an in-memory timer *and*
     * tell the scheduler.
     *
     * The in-memory timer can be more precise than the scheduler, and
     * avoids reliance on an external service. The scheduler will wake up
     * the server if it's stopped.
     */
    const enqueuePollAt = async (date: Readonly<Date>): Promise<void> => {
      const isRequestedDateInTheFuture = new Date() < date;
      if (!isRequestedDateInTheFuture) {
        // If you're using synchronous SQLite, we want to finish unwinding the call stack
        // before dispatching another poll event.
        await flushEventLoop();
        enqueuePollNow();
        return;
      }

      soonestTimer.scheduleAt(date);

      const schedulerPollTime = getSchedulerPollTime(date, siteIdentifier);

      const pollsScheduledAtCache = this.#pollsScheduledAtCache;
      if (pollsScheduledAtCache.has(schedulerPollTime.getTime())) {
        return;
      }

      try {
        const key = await internalKeys.get('ghost-scheduler');
        await schedulerAdapter.schedule(
          buildSignedJob({
            apiUrl,
            path: ['automations', 'poll'],
            time: schedulerPollTime.getTime(),
            key,
            getIdempotencyKey: (url) =>
              getSchedulerIdempotencyKey({
                namespace: 'automations',
                date: schedulerPollTime,
                url,
              }),
          }),
        );

        // If a request is pending while we rotate keys, don't record that as a
        // successful poll.
        if (pollsScheduledAtCache === this.#pollsScheduledAtCache) {
          recordSuccessfulPoll(pollsScheduledAtCache, schedulerPollTime.getTime());
        }
      } catch (err) {
        logging.error(
          { event: { name: 'automations.enqueue-poll.error' }, err, at: date.toISOString() },
          'Failed to enqueue automations poll',
        );
      }
    };

    domainEvents.subscribe(
      StartAutomationsPollEvent,
      oneAtATime(() =>
        poll({
          automationsApi,
          isMemberInSegment: (memberId, segmentId) => segments.hasMember(segmentId, memberId),
          memberWelcomeEmailService: memberWelcomeEmails.service,
          scheduleAutomationEmailAnalyticsJob,
          enqueueAnotherPollAt: enqueuePollAt,
          isEmailVerificationRequired,
        }),
      ),
    );

    domainEvents.subscribe(
      StartAutomationsPollEvent,
      oneAtATime(() =>
        welcomeEmailAutomationPoll({
          memberWelcomeEmailService: memberWelcomeEmails.service,
          enqueueAnotherPollAt: enqueuePollAt,
        }),
      ),
    );

    const labelTriggers = new LRUCache<string, boolean>({
      max: MAX_AUTOMATIONS,
      ttl: 1000,
      fetchMethod: (labelId) => automationsApi.hasActiveLabelAddedTrigger(labelId),
      // If the cache removes an entry to make room, let any pending lookup for that entry
      // finish and return its result to callers.
      ignoreFetchAbort: true,
    });
    domainEvents.subscribe(LabelAddedToMembersEvent, async ({ data }: LabelAddedToMembersEvent) => {
      // Some operations, like CSV imports, emit "label added" events repeatedly. We don't expect
      // most of these events to have an associated automation, so we do this performance checking
      // lookup before doing the rest of the rigamarole. This has the disadvantage of doing an extra
      // query if there *is* a matching automation, which we defang by caching results for a second.
      const hasMatchingAutomation = await labelTriggers.fetch(data.labelId);
      if (hasMatchingAutomation) {
        await automationsApi.notify({ eventName: 'label_added', ...data });
      }
    });

    schedulerAdapter.register(this);

    // Segment checks run once a day. The scheduler wakes the site for each check, and each check
    // arms the next one while any active automation has a segment trigger.
    const getNextCheckTime = () => getNextSegmentEnteredCheckTime(new Date(), siteIdentifier);
    this.#segmentEnteredCheckScheduler = new SignedFlushScheduler({
      apiUrl,
      adapter: schedulerAdapter,
      internalKeys,
      endpoint: ['automations', 'check_segments'],
      name: 'segment_entered_check',
      findScheduledTimes: async () =>
        (await automationsApi.hasActiveSegmentEnteredTrigger())
          ? [getNextCheckTime().getTime()]
          : [],
    });
    this.#getNextSegmentEnteredCheckTime = getNextCheckTime;

    enqueuePollNow();

    this.#enqueuePollAt = enqueuePollAt;
    this.#jobsService = jobsService;
    this.#segments = segments;
  }

  /** Queues a segment check. The scheduler calls this through the Admin API. */
  async requestSegmentEnteredCheck(): Promise<void> {
    assert(this.#jobsService, 'Automations service must be initialized before checking segments');
    await this.#jobsService.dispatch(new SegmentEnteredCheckJob());
  }

  /**
   * Queues a segment check after an automation is saved, if it's live with a segment trigger. That
   * way, members already in the segment enter when it's published, not at the next scheduled check.
   */
  async requestSegmentEnteredCheckIfPublished(
    automation: Readonly<Pick<Automation, 'status' | 'trigger_rules'>>,
  ): Promise<void> {
    const hasSegmentTrigger = automation.trigger_rules.some(
      (rule) => rule.trigger_type === 'segment_entered',
    );
    if (automation.status === 'active' && hasSegmentTrigger) {
      await this.requestSegmentEnteredCheck();
    }
  }

  /** Arms the next segment check, if any active automation has a segment trigger. */
  async scheduleNextSegmentEnteredCheck(): Promise<void> {
    const scheduler = this.#segmentEnteredCheckScheduler;
    const getNextCheckTime = this.#getNextSegmentEnteredCheckTime;
    assert(scheduler && getNextCheckTime, 'Automations service must be initialized first');
    if (await automationsApi.hasActiveSegmentEnteredTrigger()) {
      await scheduler.scheduleAt(getNextCheckTime().getTime());
    }
  }

  /**
   * Re-arms the next segment check at boot. Unlike other scheduler consumers, this runs whatever
   * the adapter, so a site whose wake-up was lost gets a new one the next time it starts. It
   * schedules at most one job, which a persistent adapter recognises as the one it already holds.
   */
  async rescheduleSegmentEnteredChecks(): Promise<void> {
    assert(this.#segmentEnteredCheckScheduler, 'Automations service must be initialized first');
    await this.#segmentEnteredCheckScheduler.rescheduleAll();
  }

  /** Enters the members of each segment with an active automation into it. Run by a job. */
  async enterMembersIntoSegmentAutomations(): Promise<void> {
    const segments = this.#segments;
    assert(segments, 'Automations service must be initialized before checking segments');

    // Arm the next check first, so a failed check doesn't stop the scheduled checks.
    try {
      await this.scheduleNextSegmentEnteredCheck();
    } catch (err) {
      logging.error(
        { event: { name: 'automations.segment_entered.schedule_failed' }, err },
        'Failed to schedule the next segment check',
      );
    }

    await automationsApi.enterMembersIntoSegmentAutomations(
      async (segmentId) => (await segments.members(segmentId)).memberIds,
    );
  }

  /**
   * Re-arm the poll chain. A queued poll signed under the previous scheduler
   * key fails JWT verification when fired; this dispatches a fresh in-process
   * poll that re-schedules the next callback under the current key.
   */
  async rescheduleAll(): Promise<void> {
    this.#pollsScheduledAtCache = new Set();
    await this.#enqueuePollAt?.(new Date());
  }

  async __testOnlyEnqueuePollAt(date: Readonly<Date>): Promise<void> {
    assert(this.#enqueuePollAt, 'Tests should not call this before initialization');
    return await this.#enqueuePollAt(date);
  }
}
