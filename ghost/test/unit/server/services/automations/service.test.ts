import assert from 'node:assert/strict';
import sinon from 'sinon';
import logging from '@tryghost/logging';
import type { Mock } from 'vitest';
import { randomUUID } from 'node:crypto';
import { setImmediate as flushEventLoop } from 'node:timers/promises';

import { AutoFillingMap } from '#support/collections';
import type {
  InternalApiKey,
  InternalIntegrationSlug,
} from '../../../../../core/server/services/internal-keys';
import { StartAutomationsPollEvent } from '../../../../../core/server/services/automations/events/start-automations-poll-event';
import * as automationsApi from '../../../../../core/server/services/automations/automations-api';
import { LabelAddedToMembersEvent } from '../../../../../core/shared/events/label-added-to-members-event';
import { AutomationsService } from '../../../../../core/server/services/automations/service';
import { MAX_CACHED_SCHEDULER_POLL_TIMES } from '../../../../../core/server/services/automations/constants';
import {
  getNextSegmentEnteredCheckTime,
  getSchedulerPollTime,
} from '../../../../../core/server/services/automations/scheduler-poll-time';
import { SegmentEnteredCheckJob } from '../../../../../core/server/services/automations/jobs/segment-entered-check-job';
import { poll } from '../../../../../core/server/services/automations/poll';

vi.mock('../../../../../core/server/services/automations/poll', () => ({ poll: vi.fn() }));
vi.mock('../../../../../core/server/services/member-welcome-emails', () => ({
  default: { service: {} },
}));

vi.mock(
  '../../../../../core/server/services/automations/automations-api',
  async (importOriginal) => ({
    ...(await importOriginal<typeof automationsApi>()),
    enterMembersIntoSegmentAutomations: vi.fn(),
    hasActiveLabelAddedTrigger: vi.fn(),
    hasActiveSegmentEnteredTrigger: vi.fn(),
    notify: vi.fn(),
  }),
);

// The scheduler arms a flush one second past the whole second it was asked for.
const getNextSegmentEnteredCheckFireTime = (siteUuid: string): number =>
  Math.floor(getNextSegmentEnteredCheckTime(new Date(), siteUuid).getTime() / 1000) * 1000 + 1000;

type InitOptions = Parameters<AutomationsService['init']>[0];
type DomainEvents = InitOptions['domainEvents'];
type DomainEventsStub = sinon.SinonStubbedInstance<DomainEvents>;
type SchedulerAdapter = InitOptions['schedulerAdapter'];
type SchedulerAdapterStub = sinon.SinonStubbedInstance<SchedulerAdapter>;

describe('automations service', function () {
  let automations: AutomationsService;
  let domainEvents: DomainEventsStub;
  let schedulerAdapter: SchedulerAdapterStub;
  let initOptions: InitOptions;
  let jobsService: { dispatch: sinon.SinonStub };
  let siteUuid: string;
  let segments: {
    members: Mock<InitOptions['segments']['members']>;
    hasMember: Mock<InitOptions['segments']['hasMember']>;
  };

  beforeEach(function () {
    const internalKeys = new AutoFillingMap<InternalIntegrationSlug, Promise<InternalApiKey>>(
      (slug) => Promise.reject(new Error(`Test internalKeys not seeded for slug ${slug}`)),
    );
    internalKeys.set('ghost-scheduler', Promise.resolve({ id: 'k1', secret: 'aaaa' }));

    automations = new AutomationsService();
    domainEvents = {
      dispatch: sinon.stub(),
      subscribe: sinon.stub(),
    };
    schedulerAdapter = {
      run: sinon.stub(),
      schedule: sinon.stub(),
      unschedule: sinon.stub(),
      register: sinon.stub(),
    };
    jobsService = { dispatch: sinon.stub().resolves() };
    siteUuid = randomUUID();
    segments = {
      members: vi.fn<InitOptions['segments']['members']>().mockResolvedValue({
        segment: {} as Awaited<ReturnType<InitOptions['segments']['members']>>['segment'],
        memberIds: ['member-1', 'member-2'],
      }),
      hasMember: vi.fn<InitOptions['segments']['hasMember']>().mockResolvedValue(true),
    };
    initOptions = {
      domainEvents,
      apiUrl: 'https://fake.example.com/ghost/api/admin',
      schedulerAdapter,
      jobsService,
      segments,
      siteUuid,
      internalKeys,
      isEmailVerificationRequired: sinon.stub().resolves(false),
    };
  });

  afterEach(function () {
    sinon.restore();
    vi.resetAllMocks();
  });

  describe('init', function () {
    it('dispatches a StartAutomationsPollEvent', async function () {
      automations.init(initOptions);
      await flushEventLoop();
      sinon.assert.calledWith(
        domainEvents.dispatch,
        sinon.match.instanceOf(StartAutomationsPollEvent),
      );
    });

    it('subscribes to StartAutomationsPollEvent', function () {
      automations.init(initOptions);
      sinon.assert.called(domainEvents.subscribe);
      sinon.assert.calledWith(domainEvents.subscribe, StartAutomationsPollEvent, sinon.match.func);
    });

    it('subscribes to LabelAddedToMembersEvent', function () {
      automations.init(initOptions);
      sinon.assert.called(domainEvents.subscribe);
      sinon.assert.calledWith(domainEvents.subscribe, LabelAddedToMembersEvent, sinon.match.func);
    });

    it('subscribes each poller only once when init is called multiple times', function () {
      automations.init(initOptions);
      sinon.assert.calledThrice(domainEvents.subscribe);

      automations.init(initOptions);
      automations.init(initOptions);
      automations.init(initOptions);
      automations.init(initOptions);
      sinon.assert.calledThrice(domainEvents.subscribe);
    });
  });

  describe('polling', function () {
    it('checks segment membership through the segments service', async function () {
      automations.init(initOptions);
      const subscription = domainEvents.subscribe
        .getCalls()
        .find((call: sinon.SinonSpyCall) => call.args[0] === StartAutomationsPollEvent);
      assert.ok(subscription);

      await subscription.args[1](StartAutomationsPollEvent.create());

      const pollOptions = vi.mocked(poll).mock.calls[0]?.[0];
      assert.ok(pollOptions);
      await expect(pollOptions.isMemberInSegment('member-1', 'segment-id')).resolves.toBe(true);
      expect(segments.hasMember).toHaveBeenCalledExactlyOnceWith('segment-id', 'member-1');
    });
  });

  describe('label additions', function () {
    beforeEach(function () {
      automations.init(initOptions);
    });

    function addLabel(labelId: string, memberId: string) {
      const subscription = domainEvents.subscribe.withArgs(LabelAddedToMembersEvent).firstCall;
      const event = new LabelAddedToMembersEvent({ labelId, memberIds: [memberId], isBulk: false });
      return subscription.args[1](event);
    }

    it('notifies automations for each member after looking up their shared label once', async function () {
      const lookup = vi.mocked(automationsApi.hasActiveLabelAddedTrigger).mockResolvedValue(true);
      await Promise.all([addLabel('welcome', 'alice'), addLabel('welcome', 'bob')]);

      expect(lookup).toHaveBeenCalledOnce();
      expect(automationsApi.notify).toHaveBeenCalledTimes(2);
    });

    it('refreshes a cached miss after one second', async function () {
      const clock = sinon.useFakeTimers({ now: 1, toFake: ['Date', 'setTimeout', 'clearTimeout'] });
      sinon.stub(performance, 'now').callsFake(() => clock.now);
      vi.mocked(automationsApi.hasActiveLabelAddedTrigger)
        .mockResolvedValueOnce(false)
        .mockResolvedValue(true);
      await addLabel('label', 'a');
      clock.tick(1000);
      await addLabel('label', 'b');
      expect(automationsApi.notify).not.toHaveBeenCalled();
      clock.tick(1);
      await addLabel('label', 'c');
      expect(automationsApi.notify).toHaveBeenCalledOnce();
    });
  });

  describe('enterMembersIntoSegmentAutomations', function () {
    it('fails before init', async function () {
      await expect(automations.enterMembersIntoSegmentAutomations()).rejects.toThrow();
      expect(automationsApi.enterMembersIntoSegmentAutomations).not.toHaveBeenCalled();
    });

    it('reads the members of each segment through the segments service', async function () {
      const enter = vi
        .mocked(automationsApi.enterMembersIntoSegmentAutomations)
        .mockResolvedValue(undefined);
      automations.init(initOptions);

      await automations.enterMembersIntoSegmentAutomations();

      expect(enter).toHaveBeenCalledOnce();
      const getMemberIdsInSegment = enter.mock.calls[0]?.[0];
      assert.ok(getMemberIdsInSegment);
      await expect(getMemberIdsInSegment('segment-id')).resolves.toEqual(['member-1', 'member-2']);
      expect(segments.members).toHaveBeenCalledExactlyOnceWith('segment-id');
    });

    it('does not check segments on its own', async function () {
      vi.useFakeTimers();
      try {
        automations.init(initOptions);
        await vi.advanceTimersByTimeAsync(7 * 24 * 60 * 60 * 1000);
        expect(automationsApi.enterMembersIntoSegmentAutomations).not.toHaveBeenCalled();
      } finally {
        vi.clearAllTimers();
        vi.useRealTimers();
      }
    });

    it('arms the next check before checking', async function () {
      vi.mocked(automationsApi.hasActiveSegmentEnteredTrigger).mockResolvedValue(true);
      automations.init(initOptions);

      await automations.enterMembersIntoSegmentAutomations();
      await flushEventLoop();

      const nextCheckTime = getNextSegmentEnteredCheckFireTime(siteUuid);
      sinon.assert.calledOnceWithExactly(
        schedulerAdapter.schedule,
        sinon.match({
          time: nextCheckTime,
          url: sinon.match(
            (value) =>
              typeof value === 'string' &&
              new URL(value).pathname.endsWith('/automations/check_segments'),
          ),
          extra: { httpMethod: 'PUT', idempotencyKey: sinon.match.string },
        }),
      );
      expect(automationsApi.enterMembersIntoSegmentAutomations).toHaveBeenCalledOnce();
    });

    it('stops arming checks once no active automation has a segment trigger', async function () {
      vi.mocked(automationsApi.hasActiveSegmentEnteredTrigger).mockResolvedValue(false);
      automations.init(initOptions);

      await automations.enterMembersIntoSegmentAutomations();

      sinon.assert.notCalled(schedulerAdapter.schedule);
      expect(automationsApi.enterMembersIntoSegmentAutomations).toHaveBeenCalledOnce();
    });

    it('still checks when arming the next check fails', async function () {
      vi.mocked(automationsApi.hasActiveSegmentEnteredTrigger).mockRejectedValue(
        new Error('Database is down'),
      );
      const loggingError = sinon.stub(logging, 'error');
      automations.init(initOptions);

      await automations.enterMembersIntoSegmentAutomations();

      sinon.assert.calledOnce(loggingError);
      expect(automationsApi.enterMembersIntoSegmentAutomations).toHaveBeenCalledOnce();
    });

    it('rejects when the check fails, so the job reports it', async function () {
      vi.mocked(automationsApi.enterMembersIntoSegmentAutomations).mockRejectedValue(
        new Error('Database is down'),
      );
      automations.init(initOptions);

      await expect(automations.enterMembersIntoSegmentAutomations()).rejects.toThrow(
        'Database is down',
      );
    });
  });

  describe('requestSegmentEnteredCheck', function () {
    it('fails before init', async function () {
      await expect(automations.requestSegmentEnteredCheck()).rejects.toThrow();
    });

    it('queues a segment-entered-check job', async function () {
      automations.init(initOptions);

      await automations.requestSegmentEnteredCheck();

      sinon.assert.calledOnceWithExactly(
        jobsService.dispatch,
        sinon.match.instanceOf(SegmentEnteredCheckJob),
      );
    });
  });

  describe('requestSegmentEnteredCheckIfPublished', function () {
    const segmentRule = {
      trigger_type: 'segment_entered',
      segment_id: 'segment-id',
      scope: null,
      product_id: null,
      direction: null,
    } as const;

    it('queues a segment-entered-check job for a live automation with a segment trigger', async function () {
      automations.init(initOptions);

      await automations.requestSegmentEnteredCheckIfPublished({
        status: 'active',
        trigger_rules: [segmentRule],
      });

      sinon.assert.calledOnceWithExactly(
        jobsService.dispatch,
        sinon.match.instanceOf(SegmentEnteredCheckJob),
      );
    });

    it.each(['inactive', 'archived'] as const)(
      'does nothing for an %s automation',
      async function (status) {
        automations.init(initOptions);

        await automations.requestSegmentEnteredCheckIfPublished({
          status,
          trigger_rules: [segmentRule],
        });

        sinon.assert.notCalled(jobsService.dispatch);
      },
    );

    it('does nothing for a live automation with another trigger', async function () {
      automations.init(initOptions);

      await automations.requestSegmentEnteredCheckIfPublished({
        status: 'active',
        trigger_rules: [
          {
            trigger_type: 'label_added',
            label_id: 'label-id',
            scope: null,
            product_id: null,
            direction: null,
          },
        ],
      });

      sinon.assert.notCalled(jobsService.dispatch);
    });
  });

  describe('rescheduleSegmentEnteredChecks', function () {
    it('arms the next check when an active automation has a segment trigger', async function () {
      vi.mocked(automationsApi.hasActiveSegmentEnteredTrigger).mockResolvedValue(true);
      automations.init(initOptions);

      await automations.rescheduleSegmentEnteredChecks();
      await flushEventLoop();

      const nextCheckTime = getNextSegmentEnteredCheckFireTime(siteUuid);
      sinon.assert.calledOnceWithExactly(
        schedulerAdapter.schedule,
        sinon.match({ time: nextCheckTime }),
      );
    });

    it('arms nothing when no active automation has a segment trigger', async function () {
      vi.mocked(automationsApi.hasActiveSegmentEnteredTrigger).mockResolvedValue(false);
      automations.init(initOptions);

      await automations.rescheduleSegmentEnteredChecks();
      await flushEventLoop();

      sinon.assert.notCalled(schedulerAdapter.schedule);
      sinon.assert.notCalled(schedulerAdapter.unschedule);
    });
  });

  describe('enqueueing poll', function () {
    beforeEach(async function () {
      automations.init(initOptions);
      await flushEventLoop();
      domainEvents.dispatch.resetHistory();
    });

    it('dispatches a StartAutomationsPollEvent if date is in the past', async function () {
      const past = new Date(Date.now() - 1000);
      await automations.__testOnlyEnqueuePollAt(past);

      sinon.assert.calledOnceWithExactly(
        domainEvents.dispatch,
        sinon.match.instanceOf(StartAutomationsPollEvent),
      );

      sinon.assert.notCalled(schedulerAdapter.schedule);
    });

    it('dispatches a StartAutomationsPollEvent if date is now', async function () {
      const now = new Date('2026-01-01T00:00:00.000Z');
      sinon.useFakeTimers({ now, toFake: ['Date'] });

      await automations.__testOnlyEnqueuePollAt(now);

      sinon.assert.calledOnceWithExactly(
        domainEvents.dispatch,
        sinon.match.instanceOf(StartAutomationsPollEvent),
      );

      sinon.assert.notCalled(schedulerAdapter.schedule);
    });

    it('schedules an in-memory timer if date is in the future', async function () {
      const clock = sinon.useFakeTimers(new Date('2026-01-01T00:00:00.000Z').getTime());
      const future = new Date(Date.now() + 1000);

      await automations.__testOnlyEnqueuePollAt(future);
      await clock.tickAsync(999);

      sinon.assert.notCalled(domainEvents.dispatch);

      await clock.tickAsync(1);

      sinon.assert.calledOnceWithExactly(
        domainEvents.dispatch,
        sinon.match.instanceOf(StartAutomationsPollEvent),
      );
    });

    it('can schedule a timer for far in the future, avoiding setTimeout limits', async function () {
      const clock = sinon.useFakeTimers(new Date('2026-01-01T00:00:00.000Z').getTime());
      const thirtyDays = 30 * 24 * 60 * 60 * 1000;
      const future = new Date(Date.now() + thirtyDays);

      await automations.__testOnlyEnqueuePollAt(future);

      await clock.tickAsync(thirtyDays - 1);

      sinon.assert.notCalled(domainEvents.dispatch);

      await clock.tickAsync(1);

      sinon.assert.calledOnceWithExactly(
        domainEvents.dispatch,
        sinon.match.instanceOf(StartAutomationsPollEvent),
      );
    });

    it('cancels future in-memory timers if the date is sooner than the previous date', async function () {
      const clock = sinon.useFakeTimers(new Date('2026-01-01T00:00:00.000Z').getTime());
      const later = new Date(Date.now() + 10_000);
      const sooner = new Date(Date.now() + 5000);

      await automations.__testOnlyEnqueuePollAt(later);
      await automations.__testOnlyEnqueuePollAt(sooner);
      await clock.tickAsync(4999);

      sinon.assert.notCalled(domainEvents.dispatch);

      await clock.tickAsync(1);

      sinon.assert.calledOnceWithExactly(
        domainEvents.dispatch,
        sinon.match.instanceOf(StartAutomationsPollEvent),
      );

      await clock.tickAsync(5000);

      sinon.assert.calledOnce(domainEvents.dispatch);
    });

    it("doesn't cancel future in-memory timers if the date is later than a previous date", async function () {
      const clock = sinon.useFakeTimers(new Date('2026-01-01T00:00:00.000Z').getTime());
      const sooner = new Date(Date.now() + 5000);
      const later = new Date(Date.now() + 10_000);

      await automations.__testOnlyEnqueuePollAt(sooner);
      await automations.__testOnlyEnqueuePollAt(later);
      await clock.tickAsync(4999);

      sinon.assert.notCalled(domainEvents.dispatch);

      await clock.tickAsync(1);

      sinon.assert.calledOnceWithExactly(
        domainEvents.dispatch,
        sinon.match.instanceOf(StartAutomationsPollEvent),
      );

      await clock.tickAsync(5000);

      sinon.assert.calledOnce(domainEvents.dispatch);
    });

    it('reaches out to the scheduler for dates in the future', async function () {
      const future = new Date(Date.now() + 10_000);
      await automations.__testOnlyEnqueuePollAt(future);

      sinon.assert.calledOnceWithExactly(
        schedulerAdapter.schedule,
        sinon.match({
          time: sinon.match(
            (value) => value >= future.getTime() && value < future.getTime() + 15 * 60 * 1000,
          ),
          url: sinon.match(
            (value) => typeof value === 'string' && new URL(value).searchParams.has('token'),
          ),
          extra: {
            httpMethod: 'PUT',
            idempotencyKey: sinon.match.string,
          },
        }),
      );

      sinon.assert.neverCalledWith(
        domainEvents.dispatch,
        sinon.match.instanceOf(StartAutomationsPollEvent),
      );
    });

    it('de-duplicates successful scheduler calls for the same slot', async function () {
      sinon.useFakeTimers({ now: new Date('2026-01-01') });
      assert(typeof initOptions.siteUuid === 'string');
      const slot = getSchedulerPollTime(new Date(Date.now() + 60_000), initOptions.siteUuid);

      await automations.__testOnlyEnqueuePollAt(slot);
      await automations.__testOnlyEnqueuePollAt(new Date(slot.getTime() - 1));

      sinon.assert.calledOnce(schedulerAdapter.schedule);
    });

    it("doesn't de-duplicate scheduler calls for different slots", async function () {
      sinon.useFakeTimers({ now: new Date('2026-01-01') });
      const first = Date.now() + 60_000;

      await automations.__testOnlyEnqueuePollAt(new Date(first));
      await automations.__testOnlyEnqueuePollAt(new Date(first + 15 * 60 * 1000));

      sinon.assert.calledTwice(schedulerAdapter.schedule);
    });

    it('schedules an in-memory poll even when it skips the scheduler call', async function () {
      const clock = sinon.useFakeTimers({ now: new Date('2026-01-01') });
      assert(typeof initOptions.siteUuid === 'string');
      const slot = getSchedulerPollTime(new Date(Date.now() + 60_000), initOptions.siteUuid);
      const earlier = new Date(slot.getTime() - 1);

      await automations.__testOnlyEnqueuePollAt(earlier);
      await clock.tickAsync(earlier.getTime() - Date.now());
      domainEvents.dispatch.resetHistory();
      schedulerAdapter.schedule.resetHistory();

      await automations.__testOnlyEnqueuePollAt(slot);
      sinon.assert.notCalled(schedulerAdapter.schedule);
      sinon.assert.notCalled(domainEvents.dispatch);

      await clock.tickAsync(slot.getTime() - Date.now());
      sinon.assert.calledOnceWithExactly(
        domainEvents.dispatch,
        sinon.match.instanceOf(StartAutomationsPollEvent),
      );
    });

    it("doesn't de-duplicate failed scheduler calls", async function () {
      sinon.useFakeTimers({ now: new Date('2026-01-01') });
      const future = new Date(Date.now() + 10_000);
      schedulerAdapter.schedule.onFirstCall().rejects(new Error('Scheduler unavailable'));

      await automations.__testOnlyEnqueuePollAt(future);
      await automations.__testOnlyEnqueuePollAt(future);

      sinon.assert.calledTwice(schedulerAdapter.schedule);
      assert.equal(
        schedulerAdapter.schedule.firstCall.args[0].extra.idempotencyKey,
        schedulerAdapter.schedule.secondCall.args[0].extra.idempotencyKey,
      );
    });

    it("doesn't de-duplicate pending scheduler calls", async function () {
      sinon.useFakeTimers({
        now: new Date('2026-01-01'),
        toFake: ['Date', 'setTimeout', 'clearTimeout'],
      });
      const future = new Date(Date.now() + 10_000);
      const first = Promise.withResolvers<void>();
      schedulerAdapter.schedule.onFirstCall().returns(first.promise);

      const pending = automations.__testOnlyEnqueuePollAt(future);
      await flushEventLoop();
      sinon.assert.calledOnce(schedulerAdapter.schedule);
      await automations.__testOnlyEnqueuePollAt(future);
      sinon.assert.calledTwice(schedulerAdapter.schedule);

      first.resolve();
      await pending;
    });

    it('contacts the scheduler again for the first poll time after scheduling too many distinct times', async function () {
      sinon.useFakeTimers({ now: new Date('2026-01-01') });
      const interval = 15 * 60 * 1000;
      const first = new Date(Date.now() + interval);
      const second = new Date(first.getTime() + interval);

      for (let i = 0; i <= MAX_CACHED_SCHEDULER_POLL_TIMES; i++) {
        await automations.__testOnlyEnqueuePollAt(new Date(first.getTime() + i * interval));
      }
      assert.equal(schedulerAdapter.schedule.callCount, MAX_CACHED_SCHEDULER_POLL_TIMES + 1);

      schedulerAdapter.schedule.resetHistory();
      await automations.__testOnlyEnqueuePollAt(second);
      sinon.assert.notCalled(schedulerAdapter.schedule);
      await automations.__testOnlyEnqueuePollAt(first);
      sinon.assert.calledOnce(schedulerAdapter.schedule);
    });

    it('still skips duplicate scheduler calls when older slots expire', async function () {
      const clock = sinon.useFakeTimers({ now: new Date('2026-01-01') });
      const interval = 15 * 60 * 1000;
      const distant = new Date(Date.now() + (MAX_CACHED_SCHEDULER_POLL_TIMES + 2) * interval);
      await automations.__testOnlyEnqueuePollAt(distant);

      for (let i = 1; i < MAX_CACHED_SCHEDULER_POLL_TIMES; i++) {
        await automations.__testOnlyEnqueuePollAt(new Date(Date.now() + i * interval));
      }
      clock.setSystemTime(distant.getTime() - interval);
      await automations.__testOnlyEnqueuePollAt(new Date(distant.getTime() + interval));

      schedulerAdapter.schedule.resetHistory();
      await automations.__testOnlyEnqueuePollAt(distant);
      sinon.assert.notCalled(schedulerAdapter.schedule);
    });

    it('contacts the scheduler again for the same time after rescheduling', async function () {
      sinon.useFakeTimers({
        now: new Date('2026-01-01'),
        toFake: ['Date', 'setTimeout', 'clearTimeout'],
      });
      const future = new Date(Date.now() + 10_000);

      await automations.__testOnlyEnqueuePollAt(future);
      await automations.rescheduleAll();
      await automations.__testOnlyEnqueuePollAt(future);

      sinon.assert.calledTwice(schedulerAdapter.schedule);
    });

    it('discards the result of a scheduler call if the key rotates before it completes', async function () {
      sinon.useFakeTimers({
        now: new Date('2026-01-01'),
        toFake: ['Date', 'setTimeout', 'clearTimeout'],
      });
      const future = new Date(Date.now() + 10_000);
      const previous = Promise.withResolvers<void>();
      schedulerAdapter.schedule.onFirstCall().returns(previous.promise);

      const pending = automations.__testOnlyEnqueuePollAt(future);
      await flushEventLoop();
      sinon.assert.calledOnce(schedulerAdapter.schedule);
      initOptions.internalKeys.set(
        'ghost-scheduler',
        Promise.resolve({ id: 'k2', secret: 'bbbb' }),
      );
      await automations.rescheduleAll();
      previous.resolve();
      await pending;

      await automations.__testOnlyEnqueuePollAt(future);
      sinon.assert.calledTwice(schedulerAdapter.schedule);
      assert.equal(
        schedulerAdapter.schedule.firstCall.args[0].time,
        schedulerAdapter.schedule.secondCall.args[0].time,
      );
      assert.notEqual(
        schedulerAdapter.schedule.firstCall.args[0].extra.idempotencyKey,
        schedulerAdapter.schedule.secondCall.args[0].extra.idempotencyKey,
      );
    });
  });

  describe('rescheduleAll', function () {
    it('dispatches a fresh StartAutomationsPollEvent', async function () {
      automations.init(initOptions);
      await flushEventLoop();
      domainEvents.dispatch.resetHistory();

      await automations.rescheduleAll();

      sinon.assert.calledOnceWithExactly(
        domainEvents.dispatch,
        sinon.match.instanceOf(StartAutomationsPollEvent),
      );
    });

    it('is a no-op before init', async function () {
      await automations.rescheduleAll();
      sinon.assert.notCalled(domainEvents.dispatch);
    });
  });
});
