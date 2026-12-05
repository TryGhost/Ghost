import logging from '@tryghost/logging';
import type { SchedulerAdapter, SchedulerJob } from '@tryghost/adapter-base-scheduling';
import { fireAndForget } from '../../../shared/fire-and-forget';
import type { InternalApiKey, InternalKeys } from '../../services/internal-keys';
import { buildSignedJob } from './build-signed-job';
import type { SchedulingAdapter } from './error-capture';
import { getSchedulerIdempotencyKey } from './get-scheduler-idempotency-key';

// The default scheduling adapter can ping up to 50ms before the scheduled
// time, and the flush queries truncate "now" to whole seconds — an exactly
// on-time job could find nothing due and be consumed without sending
// anything. Arming each job just past its second avoids that.
const FLUSH_DELAY_MS = 1000;

function normalizeTime(time: number): number {
  return Math.floor(time / 1000) * 1000;
}

interface SignedFlushSchedulerOptions {
  apiUrl: string;
  adapter: SchedulerAdapter & Pick<SchedulingAdapter, 'dedupesByIdempotencyKey'>;
  internalKeys: InternalKeys;
  // Admin API path segments of the flush endpoint the armed callback hits
  // (e.g. ['gifts', 'flush_deliveries']).
  endpoint: string[];
  // snake_case identifier used to derive log event names and messages.
  name: string;
  // Times (ms since epoch) still needing a flush job, used to rebuild the
  // adapter queue at boot and on key rotation.
  findScheduledTimes(): Promise<number[]>;
  // Delays used by older versions of this callback. During key rotation,
  // those stale URL+time pairs are unscheduled alongside the current job.
  legacyDelaysMs?: number[];
}

/**
 * Arms one-shot Admin API flush callbacks through the scheduling adapter,
 * deduplicated by fire time.
 */
export class SignedFlushScheduler {
  readonly #apiUrl: string;
  readonly #adapter: SignedFlushSchedulerOptions['adapter'];
  readonly #internalKeys: InternalKeys;
  readonly #endpoint: SignedFlushSchedulerOptions['endpoint'];
  readonly #name: string;
  readonly #findScheduledTimes: SignedFlushSchedulerOptions['findScheduledTimes'];
  readonly #legacyDelaysMs: number[];
  readonly #scheduledTimes = new Set<number>();

  constructor({
    apiUrl,
    adapter,
    internalKeys,
    endpoint,
    name,
    findScheduledTimes,
    legacyDelaysMs = [],
  }: SignedFlushSchedulerOptions) {
    this.#apiUrl = apiUrl;
    this.#adapter = adapter;
    this.#internalKeys = internalKeys;
    this.#endpoint = endpoint;
    this.#name = name;
    this.#findScheduledTimes = findScheduledTimes;
    this.#legacyDelaysMs = legacyDelaysMs;
    this.#adapter.register(this);
  }

  /**
   * Arm a flush for the given fire time. Already-due work is left to the
   * caller's recovery pass.
   */
  async scheduleAt(time: number, logContext: Record<string, unknown> = {}): Promise<void> {
    time = normalizeTime(time);
    const now = Date.now();
    if (time <= now) {
      return;
    }

    // Prune elapsed one-shot times so the set can't grow for the process
    // lifetime.
    for (const armed of this.#scheduledTimes) {
      if (armed <= now) {
        this.#scheduledTimes.delete(armed);
      }
    }

    if (this.#scheduledTimes.has(time)) {
      return;
    }

    try {
      const key = await this.#internalKeys.get('ghost-scheduler');

      // A concurrent call may have armed this time during the key fetch.
      if (this.#scheduledTimes.has(time)) {
        return;
      }

      const job = this.#buildJob(time, key);
      this.#scheduledTimes.add(time);

      // Silently fail. This can leave the time marked armed. The daily
      // recovery pass will handle work whose flush never ran.
      fireAndForget(() => this.#adapter.schedule(job));
    } catch (err) {
      // Key and job-construction failures must not escape into the caller.
      // Remove any marker so a later call can retry; the caller's recovery
      // pass handles the work if it does not.
      logging.error(
        {
          event: { name: `${this.#name}_scheduler.schedule.failed` },
          err,
          ...logContext,
        },
        `Failed to schedule ${this.#name.replaceAll('_', ' ')}`,
      );
    }
  }

  /**
   * Rebuilds pending flushes under the current key, unscheduling
   * previous-key jobs during rotation; recovery handles elapsed times.
   */
  async rescheduleAll({ previousKey }: { previousKey?: InternalApiKey } = {}): Promise<void> {
    const currentKey = await this.#internalKeys.get('ghost-scheduler');
    const pending = await this.#findScheduledTimes();

    // On boot, unscheduling an identical URL and time would tombstone the
    // rebuilt job; only key rotation has a distinct stale URL to
    // unschedule.
    const bootstrap = !previousKey;
    // An adapter that dedupes by idempotency key already holds the boot job
    const skipUnschedule = bootstrap && this.#adapter.dedupesByIdempotencyKey === true;
    const scheduledTimes = new Set(pending.map(normalizeTime));

    this.#scheduledTimes.clear();

    for (const time of scheduledTimes) {
      if (time <= Date.now()) {
        continue;
      }
      // One bad time must not abort the rebuild (or boot).
      try {
        const job = this.#buildJob(time, currentKey);
        // Reuse the boot job so correctness doesn't depend on token
        // signing being deterministic.
        const staleJob = previousKey ? this.#buildJob(time, previousKey) : job;
        if (!skipUnschedule) {
          fireAndForget(() => this.#adapter.unschedule(staleJob, { bootstrap }));
        }

        if (previousKey) {
          for (const delayMs of this.#legacyDelaysMs) {
            const legacyJob = this.#buildJob(time, previousKey, delayMs);
            fireAndForget(() => this.#adapter.unschedule(legacyJob, { bootstrap }));
          }
        }

        fireAndForget(() => this.#adapter.schedule(job));
        this.#scheduledTimes.add(time);
      } catch (err) {
        logging.error(
          {
            event: { name: `${this.#name}_scheduler.reschedule.failed` },
            err,
            time,
          },
          `Failed to reschedule ${this.#name.replaceAll('_', ' ')}`,
        );
      }
    }
  }

  #buildJob(time: number, key: InternalApiKey, delayMs = FLUSH_DELAY_MS): SchedulerJob {
    return buildSignedJob({
      apiUrl: this.#apiUrl,
      path: this.#endpoint,
      time: time + delayMs,
      key,
      getIdempotencyKey: (url) =>
        getSchedulerIdempotencyKey({
          namespace: this.#name.replaceAll('_', '-'),
          date: new Date(time + delayMs),
          url,
        }),
    });
  }
}
