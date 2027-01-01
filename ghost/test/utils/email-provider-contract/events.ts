import assert from 'node:assert/strict';
import type {
  FetchEventsResult,
  ProviderEmailEvent,
} from '../../../core/server/lib/email-providers/events';
import type { EmailStream } from '../../../core/server/lib/email-providers/provider';
import { event, minutesAgo, withoutStream } from './fixtures';
import type { ContractTestContext, ProviderHarness } from './index';

type Query = {
  readonly stream?: EmailStream;
  readonly begin?: Date;
  readonly end?: Date;
  readonly types?: ProviderEmailEvent['type'][];
  readonly maxEvents?: number;
  readonly signal?: AbortSignal;
};

/** Fetches newsletter events from the last hour, unless the query says otherwise */
const fetchAll = async (
  harness: ProviderHarness,
  query: Query = {},
): Promise<{ handed: ProviderEmailEvent[]; result: FetchEventsResult }> => {
  const handed: ProviderEmailEvent[] = [];
  const result = await harness.provider.events.fetchEvents({
    stream: 'newsletters',
    begin: minutesAgo(60),
    end: minutesAgo(1),
    types: ['delivered', 'opened', 'failed', 'unsubscribed', 'complained'],
    maxEvents: Infinity,
    ...query,
    batchHandler: async (events) => {
      handed.push(...events);
    },
  });
  return { handed, result };
};

const ids = (events: ReadonlyArray<{ id: string }>) => events.map(({ id }) => id).toSorted();

export function describeEventTests({ describe, it, withHarness }: ContractTestContext): void {
  describe('events', function () {
    it(
      'hands over the requested stream’s events in the window, normalized',
      withHarness(async (harness) => {
        const published = [
          event(1, { stream: 'newsletters' }),
          event(2, { stream: 'newsletters', type: 'opened' }),
          event(3, {
            stream: 'newsletters',
            type: 'failed',
            severity: 'permanent',
            error: { code: 550, message: '550 5.1.1 mailbox unavailable', enhancedCode: '5.1.1' },
          }),
          event(5, { stream: 'newsletters', type: 'complained' }),
          event(6, { stream: 'newsletters', type: 'unsubscribed' }),
          event(7, {
            stream: 'newsletters',
            type: 'failed',
            severity: 'temporary',
            error: { code: 421, message: '421 4.7.0 try again later', enhancedCode: '4.7.0' },
          }),
        ];
        harness.publishEvents(published);

        const { handed, result } = await fetchAll(harness);

        assert.deepEqual(
          handed.toSorted((a, b) => a.id.localeCompare(b.id)),
          published.map(withoutStream),
        );
        assert.deepEqual(result, { safeCursor: null, interrupted: false });
      }),
    );

    it(
      'marks a failure that the provider’s suppression list caused',
      withHarness(async (harness) => {
        const bounce = {
          type: 'failed',
          severity: 'permanent',
          error: { code: 550, message: '550 5.1.1 mailbox unavailable', enhancedCode: '5.1.1' },
        } as const;
        harness.publishEvents([
          event(1, { stream: 'newsletters', ...bounce }),
          event(2, { stream: 'newsletters', ...bounce, suppressed: true }),
        ]);

        const { handed } = await fetchAll(harness);

        assert.deepEqual(
          handed
            .map(({ id, type, severity, suppressed }) => ({ id, type, severity, suppressed }))
            .toSorted((a, b) => a.id.localeCompare(b.id)),
          [
            { id: 'event-1', type: 'failed', severity: 'permanent', suppressed: false },
            { id: 'event-2', type: 'failed', severity: 'permanent', suppressed: true },
          ],
        );
      }),
    );

    it(
      'hands over only the requested types',
      withHarness(async (harness) => {
        harness.publishEvents([
          event(1, { stream: 'newsletters' }),
          event(2, { stream: 'newsletters', type: 'opened' }),
        ]);

        const { handed } = await fetchAll(harness, { types: ['opened'] });

        assert.deepEqual(ids(handed), ['event-2']);
      }),
    );

    it(
      'leaves out other streams’ events',
      withHarness(async (harness) => {
        harness.publishEvents([
          event(1, { stream: 'newsletters' }),
          event(2, { stream: 'automations' }),
          event(3, { stream: 'gifts' }),
        ]);

        for (const [stream, id] of [
          ['newsletters', 'event-1'],
          ['automations', 'event-2'],
          ['gifts', 'event-3'],
        ] as const) {
          const { handed } = await fetchAll(harness, { stream });
          assert.deepEqual(ids(handed), [id], stream);
        }
      }),
    );

    it(
      'leaves out events outside the window',
      withHarness(async (harness) => {
        harness.publishEvents([
          event(1, { stream: 'newsletters', timestamp: minutesAgo(40) }),
          event(2, { stream: 'newsletters', timestamp: minutesAgo(30) }),
          event(3, { stream: 'newsletters', timestamp: minutesAgo(20) }),
        ]);

        const { handed } = await fetchAll(harness, { begin: minutesAgo(35), end: minutesAgo(25) });

        assert.deepEqual(ids(handed), ['event-2']);
      }),
    );

    it(
      'misses nothing when a fetch that stopped at maxEvents resumes from its safe cursor',
      withHarness(async (harness) => {
        const published = Array.from({ length: 7 }, (_, index) =>
          event(index + 1, { stream: 'newsletters' }),
        );
        harness.publishEvents(published);

        const first = await fetchAll(harness, { maxEvents: 2 });
        assert.ok(first.handed.length >= 2);
        let handed = first.handed;
        if (new Set(ids(handed)).size < published.length) {
          assert.ok(first.result.safeCursor, 'a fetch that stopped early needs a safe cursor');
          const second = await fetchAll(harness, { begin: first.result.safeCursor });
          handed = [...handed, ...second.handed];
        }

        assert.deepEqual([...new Set(ids(handed))], ids(published));
      }),
    );

    it(
      'stops when its signal is aborted, and misses nothing on resuming',
      withHarness(async (harness) => {
        // The first event is just after begin, so a cursor past it would skip it
        harness.publishEvents([
          event(1, { stream: 'newsletters', timestamp: minutesAgo(59) }),
          event(2, { stream: 'newsletters' }),
        ]);
        const begin = minutesAgo(60);
        const controller = new AbortController();
        controller.abort();

        const first = await fetchAll(harness, { begin, signal: controller.signal });
        assert.equal(first.result.interrupted, true);
        const second = await fetchAll(harness, { begin: first.result.safeCursor ?? begin });

        assert.deepEqual(
          [...new Set(ids([...first.handed, ...second.handed]))],
          ['event-1', 'event-2'],
        );
      }),
    );

    it(
      'hands over nothing while unconfigured',
      withHarness(
        async (harness) => {
          harness.publishEvents([event(1, { stream: 'newsletters' })]);

          const { handed, result } = await fetchAll(harness);

          assert.deepEqual(handed, []);
          assert.deepEqual(result, { safeCursor: null, interrupted: false });
        },
        { configured: false },
      ),
    );
  });
}
