import assert from 'node:assert/strict';
import sinon from 'sinon';

import { EmailAnalyticsService } from '../../../../../core/server/services/email-analytics/email-analytics-service';
import { Queries } from '../../../../../core/server/services/email-analytics/lib/queries';
import type { EmailAnalyticsEvent } from '../../../../../core/server/lib/resend/resend-event-mapper';

type ServiceOptions = ConstructorParameters<typeof EmailAnalyticsService>[0];
type ServiceDependencies = Omit<ServiceOptions, 'queries'> & {
  queries?: Partial<ServiceOptions['queries']>;
};
type BatchHandler = (events: any[]) => Promise<void>;

const JOB_NAMES = {
  latestNonOpened: 'email-analytics-latest-others',
  missing: 'email-analytics-missing',
  latestOpened: 'email-analytics-latest-opened',
  scheduled: 'email-analytics-scheduled',
};

const NEWSLETTER_CURSOR_SEED = {
  tableName: 'email_recipients',
  eventColumns: {
    delivered: 'delivered_at',
    opened: 'opened_at',
    failed: 'failed_at',
  },
};

function createService({
  queries: queryOverrides,
  ...serviceOverrides
}: Partial<ServiceDependencies> = {}) {
  const queries = sinon.createStubInstance(Queries);
  Object.assign(queries, queryOverrides);

  return new EmailAnalyticsService({
    queries,
    fetchEvents: sinon.stub().resolves(),
    createEventProcessor: createStubEventProcessor,
    jobNames: JOB_NAMES,
    cursorSeed: NEWSLETTER_CURSOR_SEED,
    ...serviceOverrides,
  });
}

/**
 * Create a stub implementing the EventProcessor interface.
 */
function createStubEventProcessor() {
  return {
    processBatch: sinon.stub().resolves(),
    aggregate: sinon.stub().resolves({ emailAggregationTimeMs: 0, memberAggregationTimeMs: 0 }),
  };
}

function pushedEvent(type: EmailAnalyticsEvent['type']): EmailAnalyticsEvent {
  return {
    id: 'msg_1',
    type,
    recipientEmail: 'member@example.com',
    emailId: 'email-1',
    providerId: undefined,
    provider: 'resend',
    timestamp: new Date(2024, 0, 1),
    error: null,
  };
}

describe('EmailAnalyticsService', function () {
  let clock: sinon.SinonFakeTimers;

  beforeEach(function () {
    clock = sinon.useFakeTimers(new Date(2024, 0, 1));
  });

  afterEach(function () {
    clock.restore();
  });

  describe('getStatus', function () {
    it('returns status object', function () {
      // these are null because we're not running them before calling this
      const service = createService();
      const result = service.getStatus();
      assert.deepEqual(result, {
        latest: {
          jobName: 'email-analytics-latest-others',
          running: false,
          fetchedThrough: null,
          lagSeconds: null,
        },
        latestOpened: {
          jobName: 'email-analytics-latest-opened',
          running: false,
          fetchedThrough: null,
          lagSeconds: null,
        },
        missing: {
          jobName: 'email-analytics-missing',
          running: false,
          fetchedThrough: null,
          lagSeconds: null,
        },
        scheduled: {
          jobName: 'email-analytics-scheduled',
          running: false,
        },
      });
    });

    it('uses custom job names', function () {
      const service = createService({
        jobNames: {
          latestNonOpened: 'custom-latest-others',
          latestOpened: 'custom-latest-opened',
          missing: 'custom-missing',
          scheduled: 'custom-scheduled',
        },
      });

      const result = service.getStatus();
      assert.equal(result.latest.jobName, 'custom-latest-others');
      assert.equal(result.latestOpened.jobName, 'custom-latest-opened');
      assert.equal(result.missing.jobName, 'custom-missing');
      assert.equal(result.scheduled.jobName, 'custom-scheduled');
    });

    it('uses custom scheduled job name for persistence', async function () {
      const setJobMetadata = sinon.stub().resolves();
      const service = createService({
        queries: {
          setJobMetadata,
        },
        jobNames: {
          ...JOB_NAMES,
          scheduled: 'custom-scheduled',
        },
      });

      const begin = new Date(2023, 0, 1);
      const end = new Date(2023, 0, 2);
      await service.schedule({ begin, end });
      service.cancelScheduled();

      assert.deepEqual(setJobMetadata.firstCall.args, [
        'custom-scheduled',
        {
          begin: begin.toISOString(),
          end: end.toISOString(),
        },
      ]);
      assert.deepEqual(setJobMetadata.secondCall.args, ['custom-scheduled', null]);
    });
  });

  describe('ingestion lag', function () {
    it('advances through an empty successful window and measures lag using the server clock', async function () {
      const fetchEvents = sinon.stub().resolves({});
      const service = createService({ fetchEvents });
      await service.fetchLatestNonOpenedEvents();

      const end = fetchEvents.firstCall.args[0].end;
      assert.deepEqual(service.getStatus().latest.fetchedThrough, end);
      assert.equal(service.getStatus().latest.lagSeconds, 60);
      assert.equal(service.getStatus().latest.lastEventTimestamp, undefined);

      clock.tick(90_000);
      assert.equal(service.getStatus().latest.lagSeconds, 150);
    });

    it('uses the safe cursor when a domain hits its event limit', async function () {
      const safeCursor = new Date(Date.now() - 25 * 60_000);
      const service = createService({ fetchEvents: sinon.stub().resolves({ safeCursor }) });
      await service.fetchLatestNonOpenedEvents({ maxEvents: 100 });

      assert.deepEqual(service.getStatus().latest.fetchedThrough, safeCursor);
      assert.equal(service.getStatus().latest.lagSeconds, 1500);
    });

    it('advances past the newest event when the window is exhausted', async function () {
      const timestamp = new Date(Date.now() - 7 * 60_000);
      const processor = createStubEventProcessor();
      processor.processBatch.callsFake(async (_events, _result, data) => {
        data.lastEventTimestamp = timestamp;
      });
      const fetchEvents = sinon.stub().callsFake(async ({ batchHandler }) => {
        await batchHandler([{ timestamp }]);
        return {};
      });
      const service = createService({ fetchEvents, createEventProcessor: () => processor });
      await service.fetchLatestNonOpenedEvents();

      assert.equal(service.getStatus().latest.lagSeconds, 60);
      assert.ok(
        service.getStatus().latest.fetchedThrough! > service.getStatus().latest.lastEventTimestamp!,
      );
    });

    it('keeps progress unknown when fetching is skipped', async function () {
      const service = createService({ fetchEvents: sinon.stub().resolves() });
      await service.fetchLatestNonOpenedEvents();

      assert.equal(service.getStatus().latest.fetchedThrough, null);
      assert.equal(service.getStatus().latest.lagSeconds, null);
    });

    it('keeps the previous progress after a partially processed fetch fails', async function () {
      const fetchEvents = sinon.stub().resolves({});
      const service = createService({ fetchEvents });
      await service.fetchLatestNonOpenedEvents();
      const fetchedThrough = service.getStatus().latest.fetchedThrough;
      clock.tick(60_000);
      fetchEvents.callsFake(async ({ batchHandler }) => {
        await batchHandler([{ timestamp: new Date() }]);
        throw new Error('Mailgun unavailable');
      });

      await assert.rejects(service.fetchLatestNonOpenedEvents(), /Mailgun unavailable/);
      assert.deepEqual(service.getStatus().latest.fetchedThrough, fetchedThrough);
      assert.equal(service.getStatus().latest.lagSeconds, 120);
    });

    it('keeps progress unknown when the first fetch after a restart fails', async function () {
      const service = createService({
        queries: {
          getLastEventTimestamp: sinon.stub().resolves(new Date(Date.now() - 2 * 24 * 60 * 60_000)),
        },
        fetchEvents: sinon.stub().rejects(new Error('Mailgun unavailable')),
      });

      await assert.rejects(service.fetchLatestNonOpenedEvents(), /Mailgun unavailable/);

      // The restored cursor is the last processed event, which can be days old on a quiet
      // site, so it is not treated as progress
      assert.equal(service.getStatus().latest.fetchedThrough, null);
      assert.equal(service.getStatus().latest.lagSeconds, null);
    });

    it('does not publish progress before processing and final aggregation succeed', async function () {
      const processor = createStubEventProcessor();
      const fetchEvents = sinon.stub().callsFake(async () => {
        assert.equal(service.getStatus().latest.fetchedThrough, null);
        return {};
      });
      const service = createService({ fetchEvents, createEventProcessor: () => processor });
      processor.aggregate.rejects(new Error('Aggregation failed'));

      await assert.rejects(service.fetchLatestNonOpenedEvents(), /Aggregation failed/);
      assert.equal(service.getStatus().latest.fetchedThrough, null);
      assert.equal(service.getStatus().latest.lagSeconds, null);
    });

    it('reports opens and delivery progress independently', async function () {
      const safeCursor = new Date(Date.now() - 25 * 60_000);
      const fetchEvents = sinon.stub();
      fetchEvents.onFirstCall().resolves({ safeCursor });
      fetchEvents.onSecondCall().resolves({});
      const service = createService({ fetchEvents });
      await service.fetchLatestOpenedEvents();
      await service.fetchLatestNonOpenedEvents();

      assert.equal(service.getStatus().latestOpened.lagSeconds, 1500);
      assert.equal(service.getStatus().latest.lagSeconds, 60);
      assert.equal(service.getStatus().missing.lagSeconds, null);
    });

    it('reports scheduled refetch progress without wall-clock lag', async function () {
      const begin = new Date(2023, 0, 1);
      const end = new Date(2023, 0, 8);
      const safeCursor = new Date(2023, 0, 2);
      const fetchEvents = sinon.stub().callsFake(async ({ batchHandler }) => {
        await batchHandler([{ timestamp: safeCursor }]);
        return { safeCursor };
      });
      const service = createService({ fetchEvents });
      await service.schedule({ begin, end });
      await service.fetchScheduled({ maxEvents: 1 });

      const { scheduled } = service.getStatus();
      assert.deepEqual(scheduled.schedule, { begin, end });
      assert.deepEqual(scheduled.fetchedThrough, safeCursor);
      assert.equal(Object.hasOwn(scheduled, 'lagSeconds'), false);
    });

    it('reports the missing-events recovery window separately', async function () {
      const service = createService({ fetchEvents: sinon.stub().resolves({}) });
      await service.fetchMissing();

      assert.equal(service.getStatus().missing.lagSeconds, 1800);
      assert.equal(service.getStatus().latest.lagSeconds, null);
    });
  });

  describe('getLastNonOpenedEventTimestamp', function () {
    it('returns the queried timestamp before the fallback', async function () {
      const service = createService({
        queries: {
          getLastEventTimestamp: sinon.stub().resolves(new Date(1)),
        },
      });

      const result = await service.getLastNonOpenedEventTimestamp();
      assert.deepEqual(result, new Date(1));
    });

    it('passes the configured cursor seed to the query', async function () {
      const cursorSeed = {
        tableName: 'automated_email_recipients',
        eventColumns: {
          delivered: 'delivered_at',
          opened: 'opened_at',
        },
      };
      const getLastEventTimestamp = sinon.stub().resolves(new Date(1));
      const service = createService({
        cursorSeed,
        queries: {
          getLastEventTimestamp,
        },
      });

      await service.getLastNonOpenedEventTimestamp();

      sinon.assert.calledOnceWithExactly(
        getLastEventTimestamp,
        JOB_NAMES.latestNonOpened,
        ['delivered', 'failed'],
        cursorSeed,
      );
    });

    it('returns the fallback if nothing is found', async function () {
      const service = createService({
        queries: {
          getLastEventTimestamp: sinon.stub().resolves(null),
        },
      });

      const result = await service.getLastNonOpenedEventTimestamp();
      assert.deepEqual(result, new Date(Date.now() - 30 * 60 * 1000)); // should be 30 mins prior
    });
  });

  describe('getLastSeenOpenedEventTimestamp', function () {
    it('returns the queried timestamp before the fallback', async function () {
      const service = createService({
        queries: {
          getLastEventTimestamp: sinon.stub().resolves(new Date(1)),
        },
      });

      const result = await service.getLastOpenedEventTimestamp();
      assert.deepEqual(result, new Date(1));
    });

    it('passes the configured cursor seed to the query', async function () {
      const getLastEventTimestamp = sinon.stub().resolves(new Date(1));
      const service = createService({
        queries: {
          getLastEventTimestamp,
        },
      });

      await service.getLastOpenedEventTimestamp();

      sinon.assert.calledOnceWithExactly(
        getLastEventTimestamp,
        JOB_NAMES.latestOpened,
        ['opened'],
        NEWSLETTER_CURSOR_SEED,
      );
    });

    it('returns the fallback if nothing is found', async function () {
      const service = createService({
        queries: {
          getLastEventTimestamp: sinon.stub().resolves(null),
        },
      });

      const result = await service.getLastOpenedEventTimestamp();
      assert.deepEqual(result, new Date(Date.now() - 30 * 60 * 1000)); // should be 30 mins prior
    });
  });

  describe('Fetching events', function () {
    afterEach(function () {
      sinon.restore();
    });

    it('persists the "started" cursor before fetching events', async function () {
      let resolveStartedTimestamp!: (value: void | PromiseLike<void>) => void;
      const startedTimestamp = new Promise<void>((resolve) => {
        resolveStartedTimestamp = resolve;
      });
      const fetchLatestSpy = sinon.spy();
      const service = createService({
        queries: {
          getLastEventTimestamp: sinon.stub().resolves(),
          setJobTimestamp: sinon.stub().returns(startedTimestamp),
          setJobStatus: sinon.stub().resolves(),
        },
        fetchEvents: fetchLatestSpy,
        createEventProcessor: createStubEventProcessor,
      });

      const fetchPromise = service.fetchLatestOpenedEvents();

      // Flush the event loop.
      await Promise.resolve();
      await Promise.resolve();

      sinon.assert.notCalled(fetchLatestSpy);

      resolveStartedTimestamp();
      await fetchPromise;

      sinon.assert.calledOnce(fetchLatestSpy);
    });

    describe('fetchLatestOpenedEvents', function () {
      it('fetches only opened events', async function () {
        const fetchLatestSpy = sinon.spy();
        const eventProcessor = createStubEventProcessor();
        const service = createService({
          queries: {
            getLastEventTimestamp: sinon.stub().resolves(),
            setJobTimestamp: sinon.stub().resolves(),
            setJobStatus: sinon.stub().resolves(),
          },
          fetchEvents: fetchLatestSpy,
          createEventProcessor: () => eventProcessor,
        });
        await service.fetchLatestOpenedEvents();
        sinon.assert.calledOnce(fetchLatestSpy);
        assert.deepEqual(fetchLatestSpy.getCall(0).args[0].events, ['opened']);

        // The final aggregation is delegated to the event processor
        sinon.assert.calledOnce(eventProcessor.aggregate);
        sinon.assert.calledWithMatch(eventProcessor.aggregate, {
          includeOpenedEvents: true,
          isFinal: true,
        });
      });

      it('quits if the end is before the begin', async function () {
        const fetchLatestSpy = sinon.spy();
        const service = createService({
          queries: {
            getLastEventTimestamp: sinon
              .stub()
              .resolves(new Date(Date.now() + 24 * 60 * 60 * 1000)), // 24 hours in the future
            setJobTimestamp: sinon.stub().resolves(),
            setJobStatus: sinon.stub().resolves(),
          },
          fetchEvents: fetchLatestSpy,
          createEventProcessor: createStubEventProcessor,
        });
        await service.fetchLatestOpenedEvents();
        sinon.assert.notCalled(fetchLatestSpy);
      });
    });

    describe('fetchLatestNonOpenedEvents', function () {
      it('fetches only non-opened events', async function () {
        const fetchLatestSpy = sinon.spy();
        const eventProcessor = createStubEventProcessor();
        const service = createService({
          queries: {
            getLastEventTimestamp: sinon.stub().resolves(),
            setJobTimestamp: sinon.stub().resolves(),
            setJobStatus: sinon.stub().resolves(),
          },
          fetchEvents: fetchLatestSpy,
          createEventProcessor: () => eventProcessor,
        });
        await service.fetchLatestNonOpenedEvents();
        sinon.assert.calledOnce(fetchLatestSpy);
        assert.deepEqual(fetchLatestSpy.getCall(0).args[0].events, [
          'delivered',
          'failed',
          'unsubscribed',
          'complained',
        ]);

        // The final aggregation is delegated to the event processor
        sinon.assert.calledOnce(eventProcessor.aggregate);
        sinon.assert.calledWithMatch(eventProcessor.aggregate, {
          includeOpenedEvents: false,
          isFinal: true,
        });
      });

      it('quits if the end is before the begin', async function () {
        const fetchLatestSpy = sinon.spy();
        const service = createService({
          queries: {
            getLastEventTimestamp: sinon
              .stub()
              .resolves(new Date(Date.now() + 24 * 60 * 60 * 1000)), // 24 hours in the future
            setJobTimestamp: sinon.stub().resolves(),
            setJobStatus: sinon.stub().resolves(),
          },
          fetchEvents: fetchLatestSpy,
          createEventProcessor: createStubEventProcessor,
        });
        await service.fetchLatestNonOpenedEvents();
        sinon.assert.notCalled(fetchLatestSpy);
      });
    });

    describe('fetchScheduled', function () {
      let service: EmailAnalyticsService;
      let eventProcessor: ReturnType<typeof createStubEventProcessor>;
      let setJobTimestampStub: sinon.SinonStub;
      let setJobStatusStub: sinon.SinonStub;
      let setJobMetadataStub: sinon.SinonStub;

      beforeEach(function () {
        setJobTimestampStub = sinon.stub().resolves();
        setJobStatusStub = sinon.stub().resolves();
        setJobMetadataStub = sinon.stub().resolves();
        eventProcessor = createStubEventProcessor();
        service = createService({
          queries: {
            setJobTimestamp: setJobTimestampStub,
            setJobStatus: setJobStatusStub,
            setJobMetadata: setJobMetadataStub,
          },
          fetchEvents: ({ batchHandler }: { batchHandler: BatchHandler }) => {
            const events = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
            return batchHandler(events);
          },
          createEventProcessor: () => eventProcessor,
        });
      });

      afterEach(function () {
        sinon.restore();
      });

      it('returns 0 when nothing is scheduled', async function () {
        const result = await service.fetchScheduled();
        assert.equal(result.eventCount, 0);
        sinon.assert.notCalled(eventProcessor.processBatch);
        sinon.assert.notCalled(eventProcessor.aggregate);
      });

      it('returns 0 when fetch is canceled', async function () {
        await service.schedule({
          begin: new Date(2023, 0, 1),
          end: new Date(2023, 0, 2),
        });
        service.cancelScheduled();
        const result = await service.fetchScheduled();
        assert.equal(result.eventCount, 0);
        sinon.assert.notCalled(eventProcessor.processBatch);
        sinon.assert.notCalled(eventProcessor.aggregate);
      });

      it('returns 0 and clears metadata when a pending fetch is canceled', async function () {
        await service.schedule({
          begin: new Date(2023, 0, 1),
          end: new Date(2023, 0, 2),
        });
        service.getStatus().scheduled.canceled = true;
        setJobMetadataStub.resetHistory();

        const result = await service.fetchScheduled();

        assert.equal(result.eventCount, 0);
        sinon.assert.calledOnceWithExactly(setJobMetadataStub, JOB_NAMES.scheduled, null);
        sinon.assert.notCalled(eventProcessor.processBatch);
      });

      it('fetches events with correct parameters', async function () {
        await service.schedule({
          begin: new Date(2023, 0, 1),
          end: new Date(2023, 0, 2),
        });

        const result = await service.fetchScheduled({ maxEvents: 100 });

        assert.equal(result.eventCount, 10);
        sinon.assert.calledOnce(setJobStatusStub);
        sinon.assert.calledOnce(eventProcessor.processBatch);
        assert.deepEqual(
          eventProcessor.processBatch.getCall(0).args[0],
          [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
        );
      });

      it('resumes from the last processed event timestamp', async function () {
        const begin = new Date(2023, 0, 1);
        const lastEventTimestamp = new Date(2023, 0, 1, 12);
        const end = new Date(2023, 0, 2);
        const fetchEvents = sinon.stub().resolves();
        service = createService({
          queries: {
            getJobData: sinon.stub().resolves({
              finished_at: lastEventTimestamp,
              started_at: null,
              metadata: {
                begin: begin.toISOString(),
                end: end.toISOString(),
              },
            }),
            setJobTimestamp: setJobTimestampStub,
            setJobStatus: setJobStatusStub,
            setJobMetadata: setJobMetadataStub,
          },
          fetchEvents,
        });
        await service.restoreScheduled();

        await service.fetchScheduled();

        sinon.assert.calledOnceWithMatch(fetchEvents, {
          begin: lastEventTimestamp,
          end,
        });
      });

      it('cancels a fetch while it is processing', async function () {
        service = createService({
          queries: {
            setJobTimestamp: setJobTimestampStub,
            setJobStatus: setJobStatusStub,
            setJobMetadata: setJobMetadataStub,
          },
          fetchEvents: async ({ batchHandler }: { batchHandler: BatchHandler }) => {
            service.cancelScheduled();
            await batchHandler([1]);
          },
          createEventProcessor: () => eventProcessor,
        });
        await service.schedule({
          begin: new Date(2023, 0, 1),
          end: new Date(2023, 0, 2),
        });
        setJobMetadataStub.resetHistory();

        const result = await service.fetchScheduled();

        assert.equal(result.eventCount, 1);
        sinon.assert.calledWith(setJobMetadataStub, JOB_NAMES.scheduled, null);
        assert.equal(service.getStatus().scheduled.canceled, undefined);
      });

      it('bails when end date is before begin date', async function () {
        await service.schedule({
          begin: new Date(2023, 0, 2),
          end: new Date(2023, 0, 1),
        });
        const result = await service.fetchScheduled({ maxEvents: 100 });
        assert.equal(result.eventCount, 0);
      });

      it('resets fetchScheduledData when no events are fetched', async function () {
        service = createService({
          queries: {
            setJobTimestamp: sinon.stub().resolves(),
            setJobStatus: sinon.stub().resolves(),
            setJobMetadata: sinon.stub().resolves(),
          },
          fetchEvents: ({ batchHandler }: { batchHandler: BatchHandler }) => {
            return batchHandler([]);
          },
          createEventProcessor: createStubEventProcessor,
        });

        await service.schedule({
          begin: new Date(2023, 0, 1),
          end: new Date(2023, 0, 2),
        });
        const result = await service.fetchScheduled({ maxEvents: 100 });
        assert.equal(result.eventCount, 0);
      });
    });

    describe('schedule persistence', function () {
      let setJobMetadataStub: sinon.SinonStub;
      let service: EmailAnalyticsService;

      beforeEach(function () {
        setJobMetadataStub = sinon.stub().resolves();
        service = createService({
          queries: {
            setJobMetadata: setJobMetadataStub,
            setJobTimestamp: sinon.stub().resolves(),
            setJobStatus: sinon.stub().resolves(),
          },
          fetchEvents: ({ batchHandler }: { batchHandler: BatchHandler }) => {
            return batchHandler([]);
          },
          createEventProcessor: createStubEventProcessor,
        });
      });

      afterEach(function () {
        sinon.restore();
      });

      it('persists metadata when scheduling', async function () {
        const begin = new Date(2023, 0, 1);
        const end = new Date(2023, 0, 2);
        await service.schedule({ begin, end });

        sinon.assert.calledOnce(setJobMetadataStub);
        sinon.assert.calledWith(setJobMetadataStub, 'email-analytics-scheduled', {
          begin: begin.toISOString(),
          end: end.toISOString(),
        });
      });

      it('rejects scheduling while a fetch is running', async function () {
        await service.schedule({
          begin: new Date(2023, 0, 1),
          end: new Date(2023, 0, 2),
        });
        service.getStatus().scheduled.running = true;

        await assert.rejects(
          service.schedule({
            begin: new Date(2023, 0, 3),
            end: new Date(2023, 0, 4),
          }),
          /Already fetching scheduled events/,
        );
      });

      it('clears metadata when canceling a non-running schedule', async function () {
        await service.schedule({
          begin: new Date(2023, 0, 1),
          end: new Date(2023, 0, 2),
        });
        setJobMetadataStub.resetHistory();

        service.cancelScheduled();

        sinon.assert.calledOnce(setJobMetadataStub);
        sinon.assert.calledWith(setJobMetadataStub, 'email-analytics-scheduled', null);
      });

      it('clears metadata when fetchScheduled completes with no events', async function () {
        await service.schedule({
          begin: new Date(2023, 0, 1),
          end: new Date(2023, 0, 2),
        });
        setJobMetadataStub.resetHistory();

        await service.fetchScheduled({ maxEvents: 100 });

        sinon.assert.calledOnce(setJobMetadataStub);
        sinon.assert.calledWith(setJobMetadataStub, 'email-analytics-scheduled', null);
      });

      it('clears metadata when fetchScheduled finds end before begin', async function () {
        await service.schedule({
          begin: new Date(2023, 0, 2),
          end: new Date(2023, 0, 1),
        });
        setJobMetadataStub.resetHistory();

        await service.fetchScheduled({ maxEvents: 100 });

        sinon.assert.calledOnce(setJobMetadataStub);
        sinon.assert.calledWith(setJobMetadataStub, 'email-analytics-scheduled', null);
      });

      it('clears metadata when cancel is called on a non-running schedule', async function () {
        await service.schedule({
          begin: new Date(2023, 0, 1),
          end: new Date(2023, 0, 2),
        });
        setJobMetadataStub.resetHistory();

        service.cancelScheduled();

        // cancelScheduled on non-running calls #clearScheduledData which clears metadata
        sinon.assert.calledOnce(setJobMetadataStub);
        sinon.assert.calledWith(setJobMetadataStub, 'email-analytics-scheduled', null);

        // Subsequent fetchScheduled should be a no-op (nothing scheduled)
        const result = await service.fetchScheduled();
        assert.equal(result.eventCount, 0);
      });
    });

    describe('aggregation error handling', function () {
      function createServiceWithEventProcessor(
        eventProcessor: ReturnType<typeof createStubEventProcessor>,
      ) {
        return createService({
          queries: {
            getLastEventTimestamp: sinon.stub().resolves(),
            setJobTimestamp: sinon.stub().resolves(),
            setJobStatus: sinon.stub().resolves(),
          },
          fetchEvents: async ({ batchHandler }: { batchHandler: BatchHandler }) => {
            await batchHandler([{ type: 'delivered', timestamp: new Date(1) }]);
          },
          createEventProcessor: () => eventProcessor,
        });
      }

      it('does not fail the fetch when an intermediate aggregation fails', async function () {
        const eventProcessor = createStubEventProcessor();
        eventProcessor.aggregate
          .withArgs(sinon.match({ isFinal: false }))
          .rejects(new Error('intermediate aggregation failed'));
        const service = createServiceWithEventProcessor(eventProcessor);

        const result = await service.fetchLatestOpenedEvents();

        assert.equal(result.eventCount, 1);
        // Both the (failed) intermediate and the final aggregation ran
        sinon.assert.calledTwice(eventProcessor.aggregate);
        assert.equal(eventProcessor.aggregate.lastCall.args[0].isFinal, true);
      });

      it('rejects when the final aggregation fails', async function () {
        const eventProcessor = createStubEventProcessor();
        eventProcessor.aggregate
          .withArgs(sinon.match({ isFinal: true }))
          .rejects(new Error('final aggregation failed'));
        const service = createServiceWithEventProcessor(eventProcessor);

        await assert.rejects(service.fetchLatestOpenedEvents(), /final aggregation failed/);
      });

      it('supports processors without aggregation', async function () {
        const eventProcessor = createStubEventProcessor();
        eventProcessor.aggregate = undefined as never;
        const service = createServiceWithEventProcessor(eventProcessor);

        const result = await service.fetchLatestOpenedEvents();

        assert.equal(result.eventCount, 1);
        assert.equal(result.aggregationTimeMs, 0);
      });

      it('supports aggregation without timing details', async function () {
        const eventProcessor = createStubEventProcessor();
        eventProcessor.aggregate.resolves(undefined);
        const service = createServiceWithEventProcessor(eventProcessor);

        const result = await service.fetchLatestOpenedEvents();

        assert.equal(result.eventCount, 1);
        assert.equal(result.aggregationTimeMs, 0);
      });

      it('preserves stored counts across intermediate aggregation resets', async function () {
        const eventProcessor = createStubEventProcessor();
        eventProcessor.processBatch.callsFake(async (_events, result) => {
          result.storedOpened += 2;
          result.storedDelivered += 1;
          result.storedPermanentFailed += 1;
        });
        eventProcessor.aggregate.callsFake(async ({ processingResult }) => {
          processingResult.reset();
          return null;
        });
        const service = createService({
          queries: {
            getLastEventTimestamp: sinon.stub().resolves(),
            setJobTimestamp: sinon.stub().resolves(),
            setJobStatus: sinon.stub().resolves(),
          },
          fetchEvents: async ({ batchHandler }: { batchHandler: BatchHandler }) => {
            await batchHandler([{ type: 'opened' }]);
            await batchHandler([{ type: 'opened' }]);
          },
          createEventProcessor: () => eventProcessor,
        });

        const { result } = await service.fetchLatestOpenedEvents();
        assert.equal(result.storedOpened, 4);
        assert.equal(result.storedDelivered, 2);
        assert.equal(result.storedPermanentFailed, 2);
      });

      it('retains event counts without retaining processed IDs', async function () {
        const eventProcessor = createStubEventProcessor();
        eventProcessor.processBatch.callsFake(async (_events, result) => {
          result.merge({ opened: 1, emailIds: ['email-id'], memberIds: ['member-id'] });
        });
        const service = createServiceWithEventProcessor(eventProcessor);

        const result = await service.fetchLatestOpenedEvents();

        assert.equal(result.result.opened, 1);
        assert.deepEqual(result.result.emailIds, []);
        assert.deepEqual(result.result.memberIds, []);
      });

      it('accumulates event counts across intermediate resets', async function () {
        const eventProcessor = createStubEventProcessor();
        const batches = [
          { opened: 1, emailIds: ['email-1'], memberIds: ['member-1', 'member-2'] },
          { opened: 2, emailIds: ['email-1', 'email-2'], memberIds: ['member-2', 'member-3'] },
          { opened: 3, emailIds: ['email-2'], memberIds: ['member-3'] },
        ];
        eventProcessor.processBatch.callsFake(async (_events, result) => {
          result.merge(batches.shift());
        });
        // A processor resets the shared result after an intermediate aggregation,
        // so count deltas start from both zero and non-zero values.
        let intermediateAggregations = 0;
        eventProcessor.aggregate.callsFake(async ({ processingResult, isFinal }) => {
          if (!isFinal) {
            intermediateAggregations += 1;
            if (intermediateAggregations === 2) {
              processingResult.reset();
            }
          }
          return { emailAggregationTimeMs: 0, memberAggregationTimeMs: 0 };
        });
        const service = createService({
          queries: {
            getLastEventTimestamp: sinon.stub().resolves(),
            setJobTimestamp: sinon.stub().resolves(),
            setJobStatus: sinon.stub().resolves(),
          },
          fetchEvents: async ({ batchHandler }: { batchHandler: BatchHandler }) => {
            for (let i = 0; i < 3; i++) {
              await batchHandler([{ type: 'delivered', timestamp: new Date(i + 1) }]);
            }
          },
          createEventProcessor: () => eventProcessor,
        });

        const result = await service.fetchLatestOpenedEvents();

        assert.equal(result.eventCount, 3);
        assert.equal(result.result.opened, 6);
        assert.deepEqual(result.result.emailIds, []);
        assert.deepEqual(result.result.memberIds, []);
      });

      it('rejects when fetching events fails', async function () {
        const error = new Error('fetch failed');
        const service = createService({
          queries: {
            getLastEventTimestamp: sinon.stub().resolves(),
            setJobTimestamp: sinon.stub().resolves(),
            setJobStatus: sinon.stub().resolves(),
          },
          fetchEvents: sinon.stub().rejects(error),
        });

        await assert.rejects(service.fetchLatestOpenedEvents(), (thrown) => thrown === error);
      });

      it('rejects when fetching events throws a non-Error value', async function () {
        const service = createService({
          queries: {
            getLastEventTimestamp: sinon.stub().resolves(),
            setJobTimestamp: sinon.stub().resolves(),
            setJobStatus: sinon.stub().resolves(),
          },
          fetchEvents: async () => {
            throw 'fetch failed';
          },
        });

        await assert.rejects(
          service.fetchLatestOpenedEvents(),
          (error) => error === 'fetch failed',
        );
      });

      it('retries from the original cursor after a fetch error', async function () {
        const initialCursor = new Date(Date.now() - 10 * 60 * 1000);
        const fetchBegins: Date[] = [];
        const eventProcessor = createStubEventProcessor();
        eventProcessor.processBatch.callsFake(async (_events, _result, fetchData) => {
          fetchData.lastEventTimestamp = new Date(initialCursor.getTime() + 1000);
        });
        const fetchEvents = sinon.stub().callsFake(async ({ batchHandler, begin }) => {
          fetchBegins.push(begin);
          await batchHandler([{ timestamp: new Date(initialCursor.getTime() + 1000) }]);
          throw new Error('fallback fetch failed');
        });
        const service = createService({
          queries: {
            getLastEventTimestamp: sinon.stub().resolves(initialCursor),
            setJobTimestamp: sinon.stub().resolves(),
            setJobStatus: sinon.stub().resolves(),
          },
          fetchEvents,
          createEventProcessor: () => eventProcessor,
        });

        await assert.rejects(service.fetchLatestNonOpenedEvents(), /fallback fetch failed/);
        await assert.rejects(service.fetchLatestNonOpenedEvents(), /fallback fetch failed/);

        assert.deepEqual(fetchBegins, [initialCursor, initialCursor]);
        assert.deepEqual(service.getStatus().latest.lastEventTimestamp, initialCursor);
      });

      it('persists and advances the last processed event timestamp', async function () {
        const lastEventTimestamp = new Date(Date.now() - 10_000);
        const setJobTimestamp = sinon.stub().resolves();
        const eventProcessor = createStubEventProcessor();
        eventProcessor.processBatch.callsFake(async (_events, _result, fetchData) => {
          fetchData.lastEventTimestamp = lastEventTimestamp;
        });
        const service = createService({
          queries: {
            getLastEventTimestamp: sinon.stub().resolves(),
            setJobTimestamp,
            setJobStatus: sinon.stub().resolves(),
          },
          fetchEvents: async ({ batchHandler }: { batchHandler: BatchHandler }) => {
            await batchHandler([1]);
          },
          createEventProcessor: () => eventProcessor,
        });

        await service.fetchLatestOpenedEvents({ maxEvents: 2 });

        sinon.assert.calledWithExactly(
          setJobTimestamp,
          JOB_NAMES.latestOpened,
          'finished',
          lastEventTimestamp,
        );
        assert.deepEqual(
          service.getStatus().latestOpened.lastEventTimestamp,
          new Date(lastEventTimestamp.getTime() + 1000),
        );
      });

      it('resumes from a capped sending domain until all of its events are processed', async function () {
        const newerDomainTimestamp = new Date(Date.now() - 70_000);
        const fallbackTimestamps = [
          new Date(Date.now() - 120_000),
          new Date(Date.now() - 119_000),
          new Date(Date.now() - 118_000),
          new Date(Date.now() - 117_000),
        ];
        const setJobTimestamp = sinon.stub().resolves();
        const processedEventIds = new Set<string>();
        const eventProcessor = createStubEventProcessor();
        eventProcessor.processBatch.callsFake(async (events, _result, fetchData) => {
          for (const event of events) {
            processedEventIds.add(event.id);
            if (!fetchData.lastEventTimestamp || event.timestamp > fetchData.lastEventTimestamp) {
              fetchData.lastEventTimestamp = event.timestamp;
            }
          }
        });
        const service = createService({
          queries: {
            getLastEventTimestamp: sinon.stub().resolves(),
            setJobTimestamp,
            setJobStatus: sinon.stub().resolves(),
          },
          fetchEvents: async ({ batchHandler, begin }) => {
            const fetchIndex = fetchBegins.push(begin) - 1;
            const firstFallbackIndex = fetchIndex;
            const safeCursor = fallbackTimestamps[firstFallbackIndex + 1];

            await batchHandler([{ id: 'primary-10', timestamp: newerDomainTimestamp }]);
            await batchHandler([
              {
                id: `fallback-${firstFallbackIndex + 1}`,
                timestamp: fallbackTimestamps[firstFallbackIndex],
              },
              {
                id: `fallback-${firstFallbackIndex + 2}`,
                timestamp: safeCursor,
              },
            ]);
            return { safeCursor };
          },
          createEventProcessor: () => eventProcessor,
        });
        const fetchBegins: Date[] = [];

        await service.fetchLatestNonOpenedEvents({ maxEvents: 2 });
        await service.fetchLatestNonOpenedEvents({ maxEvents: 2 });
        await service.fetchLatestNonOpenedEvents({ maxEvents: 2 });

        assert.deepEqual(
          setJobTimestamp
            .getCalls()
            .filter((call) => call.args[1] === 'finished')
            .map((call) => call.args[2]),
          fallbackTimestamps.slice(1),
        );
        assert.deepEqual(fetchBegins.slice(1), fallbackTimestamps.slice(1, 3));
        assert.deepEqual(
          [...processedEventIds],
          ['primary-10', 'fallback-1', 'fallback-2', 'fallback-3', 'fallback-4'],
        );
        assert.deepEqual(service.getStatus().latest.lastEventTimestamp, fallbackTimestamps[3]);
      });
    });

    describe('shutdown', function () {
      function createInterruptibleService({
        aggregate,
      }: {
        aggregate?: ReturnType<typeof createStubEventProcessor>['aggregate'];
      } = {}) {
        const begin = new Date(Date.now() - 10 * 60 * 1000);
        const lastProcessed = new Date(begin.getTime() + 5000);
        const shutdown = new AbortController();
        const setJobTimestamp = sinon.stub().resolves();
        const setJobStatus = sinon.stub().resolves();
        const eventProcessor = createStubEventProcessor();
        if (aggregate) {
          eventProcessor.aggregate = aggregate;
        }
        eventProcessor.processBatch.callsFake(async (_events, result, fetchData) => {
          result.memberIds.push('member-1');
          fetchData.lastEventTimestamp = lastProcessed;
        });
        const fetchEvents = sinon.stub().callsFake(async ({ batchHandler, signal }) => {
          await batchHandler([{ timestamp: lastProcessed }]);
          shutdown.abort();
          // The client stops like a cap once the signal aborts
          return { safeCursor: lastProcessed, interrupted: signal.aborted };
        });
        const service = createService({
          queries: {
            getLastEventTimestamp: sinon.stub().resolves(begin),
            setJobTimestamp,
            setJobStatus,
          },
          fetchEvents,
          createEventProcessor: () => eventProcessor,
        });
        return {
          service,
          shutdown,
          begin,
          lastProcessed,
          setJobTimestamp,
          setJobStatus,
          eventProcessor,
          fetchEvents,
        };
      }

      it('saves the cursor at the last processed event without advancing past it', async function () {
        const { service, shutdown, lastProcessed, setJobTimestamp, fetchEvents } =
          createInterruptibleService();

        const result = await service.fetchLatestOpenedEvents({
          maxEvents: 10000,
          signal: shutdown.signal,
        });

        assert.equal(result.interrupted, true);
        sinon.assert.calledWith(fetchEvents, sinon.match({ signal: shutdown.signal }));
        sinon.assert.calledWithExactly(
          setJobTimestamp,
          JOB_NAMES.latestOpened,
          'finished',
          lastProcessed,
        );
        assert.deepEqual(service.getStatus().latestOpened.lastEventTimestamp, lastProcessed);
      });

      it('replays the run after restart when aggregation stops early', async function () {
        const aggregate = sinon
          .stub()
          .callsFake(async ({ signal }) =>
            signal?.aborted
              ? { emailAggregationTimeMs: 0, memberAggregationTimeMs: 0, interrupted: true }
              : null,
          );
        const { service, shutdown, begin, setJobTimestamp, setJobStatus } =
          createInterruptibleService({ aggregate });

        const result = await service.fetchLatestOpenedEvents({
          maxEvents: 10000,
          signal: shutdown.signal,
        });

        assert.equal(result.interrupted, true);
        sinon.assert.calledWith(aggregate, sinon.match({ isFinal: true, signal: shutdown.signal }));
        assert.ok(setJobTimestamp.getCalls().every((call) => call.args[1] !== 'finished'));
        sinon.assert.calledWithExactly(setJobStatus, JOB_NAMES.latestOpened, 'finished');
        assert.deepEqual(service.getStatus().latestOpened.lastEventTimestamp, begin);
      });

      it('lets the missing sweep finish its aggregation', async function () {
        const processor = createStubEventProcessor();
        const shutdown = new AbortController();
        const service = createService({
          queries: {
            setJobTimestamp: sinon.stub().resolves(),
            setJobStatus: sinon.stub().resolves(),
            getLastJobRunTimestamp: sinon
              .stub()
              .resolves(new Date(Date.now() - 3 * 60 * 60 * 1000)),
          },
          createEventProcessor: () => processor,
        });

        await service.fetchMissing({ signal: shutdown.signal });

        sinon.assert.calledWith(processor.aggregate, sinon.match({ signal: undefined }));
      });

      it('keeps a scheduled fetch that stopped before fetching any events', async function () {
        const setJobMetadata = sinon.stub().resolves();
        const service = createService({
          queries: {
            setJobTimestamp: sinon.stub().resolves(),
            setJobStatus: sinon.stub().resolves(),
            setJobMetadata,
          },
          fetchEvents: sinon
            .stub()
            .resolves({ safeCursor: new Date(2023, 0, 1), interrupted: true }),
        });
        await service.schedule({ begin: new Date(2023, 0, 1), end: new Date(2023, 0, 2) });

        const result = await service.fetchScheduled({ maxEvents: 100 });

        assert.equal(result.interrupted, true);
        assert.ok(service.getStatus().scheduled.schedule);
        sinon.assert.neverCalledWith(setJobMetadata, JOB_NAMES.scheduled, null);
      });
    });

    describe('restoreScheduled', function () {
      afterEach(function () {
        sinon.restore();
      });

      it('restores schedule from persisted metadata', async function () {
        const begin = new Date(2023, 0, 1);
        const end = new Date(2023, 0, 8);
        const finishedAt = new Date(2023, 0, 3);

        const service = createService({
          queries: {
            getJobData: sinon.stub().resolves({
              finished_at: finishedAt,
              started_at: null,
              metadata: {
                begin: begin.toISOString(),
                end: end.toISOString(),
              },
            }),
            setJobMetadata: sinon.stub().resolves(),
          },
        });

        await service.restoreScheduled();

        const status = service.getStatus();
        assert.deepEqual(status.scheduled.schedule, { begin, end });
        assert.deepEqual(status.scheduled.lastEventTimestamp, finishedAt);
        assert.equal(status.scheduled.running, false);
      });

      it('does nothing when no job data exists', async function () {
        const service = createService({
          queries: {
            getJobData: sinon.stub().resolves(null),
            setJobMetadata: sinon.stub().resolves(),
          },
        });

        await service.restoreScheduled();

        const status = service.getStatus();
        assert.equal(status.scheduled.schedule, undefined);
      });

      it('handles errors while restoring persisted data', async function () {
        const service = createService({
          queries: {
            getJobData: sinon.stub().rejects(new Error('read failed')),
          },
        });

        await service.restoreScheduled();

        assert.equal(service.getStatus().scheduled.schedule, undefined);
      });

      it('does nothing when metadata is null', async function () {
        const service = createService({
          queries: {
            getJobData: sinon.stub().resolves({
              finished_at: null,
              started_at: null,
              metadata: {
                begin: null,
                end: null,
              },
            }),
            setJobMetadata: sinon.stub().resolves(),
          },
        });

        await service.restoreScheduled();

        const status = service.getStatus();
        assert.equal(status.scheduled.schedule, undefined);
      });

      it('restores without resume cursor when finished_at is null', async function () {
        const begin = new Date(2023, 0, 1);
        const end = new Date(2023, 0, 8);

        const service = createService({
          queries: {
            getJobData: sinon.stub().resolves({
              finished_at: null,
              started_at: null,
              metadata: {
                begin: begin.toISOString(),
                end: end.toISOString(),
              },
            }),
            setJobMetadata: sinon.stub().resolves(),
          },
        });

        await service.restoreScheduled();

        const status = service.getStatus();
        assert.deepEqual(status.scheduled.schedule, { begin, end });
        assert.equal(status.scheduled.lastEventTimestamp, undefined);
      });

      it('handles corrupt metadata gracefully', async function () {
        const service = createService({
          queries: {
            getJobData: sinon.stub().resolves({
              finished_at: null,
              started_at: null,
              metadata: {
                begin: null,
                end: null,
              },
            }),
            setJobMetadata: sinon.stub().resolves(),
          },
        });

        await service.restoreScheduled();

        const status = service.getStatus();
        assert.equal(status.scheduled.schedule, undefined);
      });
    });

    describe('fetchMissing', function () {
      it('fetches missing events', async function () {
        const fetchLatestSpy = sinon.spy();
        const service = createService({
          queries: {
            setJobTimestamp: sinon.stub().resolves(),
            setJobStatus: sinon.stub().resolves(),
            getLastJobRunTimestamp: sinon
              .stub()
              .resolves(new Date(Date.now() - 2.5 * 60 * 60 * 1000)),
          },
          fetchEvents: fetchLatestSpy,
          createEventProcessor: createStubEventProcessor,
        });
        await service.fetchMissing();
        sinon.assert.calledOnce(fetchLatestSpy);
      });

      it('still aggregates after a missing-sweep batch fails before returning stored counts', async function () {
        const processor = createStubEventProcessor();
        processor.processBatch.callsFake(async (_events, result) => {
          result.emailIds.push('partially-written-email');
          throw new Error('batch write failed');
        });
        const service = createService({
          createEventProcessor: () => processor,
          fetchEvents: async ({ batchHandler }: { batchHandler: BatchHandler }) => {
            await batchHandler([{ type: 'delivered' }]);
          },
        });

        await assert.rejects(service.fetchMissing(), /batch write failed/);
        sinon.assert.calledOnceWithExactly(
          processor.aggregate,
          sinon.match({
            isFinal: true,
            skipUnchanged: false,
            processingResult: sinon.match({ emailIds: ['partially-written-email'] }),
          }),
        );
      });

      it('allows skipping unchanged aggregation only for the missing sweep', async function () {
        const processor = createStubEventProcessor();
        const service = createService({ createEventProcessor: () => processor });

        await service.fetchMissing();
        sinon.assert.calledWith(processor.aggregate, sinon.match({ skipUnchanged: true }));

        processor.aggregate.resetHistory();
        await service.fetchLatestOpenedEvents();
        await service.fetchLatestNonOpenedEvents();
        assert.equal(processor.aggregate.callCount, 2);
        assert.ok(processor.aggregate.args.every(([options]) => options.skipUnchanged === false));
      });

      it('quits if the end is before the begin', async function () {
        const fetchEvents = sinon.spy();
        const service = createService({
          queries: {
            getLastJobRunTimestamp: sinon.stub().resolves(new Date(Date.now() + 1000)),
          },
          fetchEvents,
        });

        const result = await service.fetchMissing();

        assert.equal(result.eventCount, 0);
        sinon.assert.notCalled(fetchEvents);
      });
    });
  });
  describe('processPushedEvents', function () {
    it('processes pushed events with one processor and aggregates once they go quiet', async function () {
      const processor = createStubEventProcessor();
      processor.processBatch.callsFake(async (events, result) => {
        result.merge({ delivered: events.length, emailIds: ['email-1'], memberIds: ['member-1'] });
      });
      const createEventProcessor = sinon.stub().returns(processor);
      const service = createService({ createEventProcessor });

      const first = await service.processPushedEvents([pushedEvent('delivered')], {
        aggregationDelayMs: 1000,
      });
      await clock.tickAsync(500);
      await service.processPushedEvents([pushedEvent('opened')], { aggregationDelayMs: 1000 });

      assert.equal(first.delivered, 1);
      sinon.assert.calledOnce(createEventProcessor);
      sinon.assert.calledTwice(processor.processBatch);
      sinon.assert.notCalled(processor.aggregate);

      await clock.tickAsync(1000);

      sinon.assert.calledOnce(processor.aggregate);
      const [options] = processor.aggregate.firstCall.args;
      assert.equal(options.includeOpenedEvents, true);
      assert.equal(options.isFinal, true);
      assert.equal(options.processingResult.delivered, 2);
      assert.deepEqual(options.processingResult.emailIds, ['email-1']);
    });

    it('runs one call at a time', async function () {
      const processor = createStubEventProcessor();
      const order: string[] = [];
      processor.processBatch.onFirstCall().callsFake(async () => {
        order.push('first:start');
        await clock.tickAsync(10);
        order.push('first:end');
      });
      processor.processBatch.onSecondCall().callsFake(async () => {
        order.push('second');
      });
      const service = createService({ createEventProcessor: () => processor });

      await Promise.all([
        service.processPushedEvents([pushedEvent('delivered')]),
        service.processPushedEvents([pushedEvent('delivered')]),
      ]);

      assert.deepEqual(order, ['first:start', 'first:end', 'second']);
    });

    it('keeps the ids of a failed aggregation for the next one', async function () {
      const processor = createStubEventProcessor();
      let call = 0;
      processor.processBatch.callsFake(async (_events, result) => {
        call += 1;
        result.merge({ emailIds: ['email-1'], memberIds: ['member-1', `member-${call + 1}`] });
      });
      let failAggregation: (err: Error) => void = () => {};
      processor.aggregate.onFirstCall().callsFake(
        () =>
          new Promise((_resolve, reject) => {
            failAggregation = reject;
          }),
      );
      const service = createService({ createEventProcessor: () => processor });

      await service.processPushedEvents([pushedEvent('delivered')]);
      const failed = assert.rejects(service.aggregatePushedEvents(), /database is locked/);
      await clock.tickAsync(0);
      // Arrives while the failing aggregation is still running
      const later = service.processPushedEvents([pushedEvent('opened')]);
      failAggregation(new Error('database is locked'));
      await failed;
      await later;
      await service.aggregatePushedEvents();

      const { processingResult } = processor.aggregate.secondCall.args[0];
      assert.deepEqual(processingResult.emailIds, ['email-1']);
      assert.deepEqual(processingResult.memberIds, ['member-1', 'member-2', 'member-3']);
    });

    it('still aggregates events stored before a failure and rejects', async function () {
      const processor = createStubEventProcessor();
      processor.processBatch.callsFake(async (_events, result) => {
        result.merge({ delivered: 1, emailIds: ['email-1'], memberIds: ['member-1'] });
        throw new Error('database is locked');
      });
      const service = createService({ createEventProcessor: () => processor });

      await assert.rejects(
        service.processPushedEvents([pushedEvent('delivered')], { aggregationDelayMs: 10 }),
        /database is locked/,
      );
      await clock.tickAsync(10);

      sinon.assert.calledOnce(processor.aggregate);
      assert.deepEqual(processor.aggregate.firstCall.args[0].processingResult.emailIds, [
        'email-1',
      ]);

      // A failed call does not block the next one
      processor.processBatch.resetBehavior();
      processor.processBatch.resolves();
      await service.processPushedEvents([pushedEvent('delivered')]);
    });
  });
});
