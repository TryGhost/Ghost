import assert from 'node:assert/strict';
import { vi } from 'vitest';
import type { Knex } from 'knex';
import type { DispatchEnvelope } from '@tryghost/adapter-base-jobs';
import { JobsOutbox } from '../../../core/server/services/jobs-service/jobs-outbox';
import { OutboxRelay } from '../../../core/server/services/jobs-service/outbox-relay';
import { JobsService } from '../../../core/server/services/jobs-service/jobs-service';
import { OutboxTracker } from '../../../core/server/services/jobs-service/outbox-tracker';
import { Job } from '../../../core/server/services/jobs-service/job';
import InMemoryJobsBackend from '../../../core/server/adapters/jobs/InMemoryJobsBackend';
import SendEmailJob from '../../../core/server/services/email-service/jobs/send-email-job';
import defaults from '../../../core/shared/config/defaults.json';

const testUtils = require('../../utils');
const jobsService = require('../../../core/server/services/jobs-service');
const DatabaseInfo = require('@tryghost/database-info');
const ObjectID = require('bson-objectid').default;
const knex = require('../../../core/server/data/db').knex;

const TABLE = 'jobs_outbox';
const isMySQL = DatabaseInfo.isMySQL(knex);

const TIMINGS = { pollIntervalMs: 20, submissionTimeoutMs: 2000, retryDelayMs: 120 };

const silentLogger = { error() {}, info() {}, warn() {} };
const noopSentry = { captureException() {} };

function newId(): string {
  return new ObjectID().toHexString();
}

function envelopeFor(
  type = 'test-job',
  data: Record<string, unknown> = { value: 1 },
): DispatchEnvelope {
  return { version: 1, payload: { job: { type, payload: JSON.stringify(data) } } };
}

interface BackendCall {
  id: string;
  envelope: DispatchEnvelope;
}

function makeBackend() {
  const calls: BackendCall[] = [];
  let behaviour: (id: string, envelope: DispatchEnvelope) => Promise<void> = async () => {};
  return {
    calls,
    on(fn: (id: string, envelope: DispatchEnvelope) => Promise<void>) {
      behaviour = fn;
    },
    async enqueue(id: string, envelope: DispatchEnvelope): Promise<void> {
      calls.push({ id, envelope });
      await behaviour(id, envelope);
    },
  };
}

class GreetJob extends Job {
  static type = 'e2e-greet';
  static replayAfterRestart = true;
  name: string;
  constructor(data: { name: string }) {
    super();
    this.name = data.name;
  }
}

class RecordingBackend extends InMemoryJobsBackend {
  readonly calls: BackendCall[] = [];
  readonly #failedOnce = new Set<string>();
  readonly #failFirst: boolean;

  constructor({ failFirst = false } = {}) {
    super();
    this.#failFirst = failFirst;
  }

  override async enqueue(id: string, envelope: DispatchEnvelope): Promise<void> {
    this.calls.push({ id, envelope });
    if (this.#failFirst && !this.#failedOnce.has(id)) {
      this.#failedOnce.add(id);
      throw new Error('forced one-time failure');
    }
    super.enqueue(id, envelope);
  }
}

// A submitted_at older than any lease, as a stopped process leaves its rows
function abandonedAt(): Date {
  return new Date(Date.now() - 10 * 60_000);
}

async function waitFor(
  check: () => Promise<boolean> | boolean,
  { timeoutMs = 4000, intervalMs = 10 } = {},
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) {
      return true;
    }
    await new Promise((resolve) => {
      setTimeout(resolve, intervalMs);
    });
  }
  return false;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function countRows(): Promise<number> {
  const [{ count }] = await knex(TABLE).count({ count: '*' });
  return Number(count);
}

async function countUnsubmitted(): Promise<number> {
  const [{ count }] = await knex(TABLE).whereNull('submitted_at').count({ count: '*' });
  return Number(count);
}

async function rowById(
  id: string,
): Promise<{ available_at: Date; submitted_at: Date | null } | undefined> {
  return knex(TABLE).select('available_at', 'submitted_at').where('id', id).first();
}

describe.runIf(isMySQL)('Jobs outbox + relay (MySQL)', function () {
  let outbox: JobsOutbox;

  beforeAll(testUtils.teardownDb);
  beforeAll(testUtils.setup());
  // A Ghost booted by an earlier file in this fork keeps its relay polling this table.
  beforeAll(() => jobsService.shutdown());

  beforeEach(async function () {
    await knex(TABLE).truncate();
    outbox = new JobsOutbox({ knex, keepUntilSettled: true });
  });

  describe('JobsOutbox.insert', function () {
    it('commits the row with the caller transaction, or rolls it back together', async function () {
      const committedId = newId();
      await knex.transaction(async (trx: Knex.Transaction) => {
        await outbox.insert({ id: committedId, envelope: envelopeFor() }, { transacting: trx });
      });
      assert.equal(await countRows(), 1, 'a committed transaction leaves the row');

      const rolledBackId = newId();
      await assert.rejects(
        knex.transaction(async (trx: Knex.Transaction) => {
          await outbox.insert({ id: rolledBackId, envelope: envelopeFor() }, { transacting: trx });
          throw new Error('roll back');
        }),
      );
      assert.equal(await rowById(rolledBackId), undefined, 'a rolled-back insert leaves no row');
      assert.equal(await countRows(), 1, 'only the committed row remains');
    });

    it('makes a freshly inserted row immediately eligible (UTC pin)', async function () {
      const id = newId();
      await outbox.insert({ id, envelope: envelopeFor() });

      const submitted: string[] = [];
      const outcome = await outbox.processNext(
        async (claimedId) => {
          submitted.push(claimedId);
        },
        { retryDelayMs: TIMINGS.retryDelayMs },
      );

      assert.deepEqual(submitted, [id], 'the row was eligible the instant after insertion');
      assert.equal(outcome.status, 'delivered');
    });
  });

  describe('JobsOutbox.releaseSubmitted', function () {
    const LEASE_MS = 60_000;

    it('clears submitted_at on every stale submitted row and returns which it released', async function () {
      const rows = [
        { type: 'greet', submittedAt: abandonedAt() },
        { type: 'not-json', submittedAt: abandonedAt() },
        { type: 'greet', submittedAt: null },
      ].map(({ type, submittedAt }) => ({
        id: newId(),
        envelope: type === 'not-json' ? '{' : JSON.stringify(envelopeFor(type)),
        created_at: new Date(),
        available_at: new Date(),
        submitted_at: submittedAt,
      }));
      await knex(TABLE).insert(rows);

      const { released, dropped } = await outbox.releaseSubmitted({
        replays: () => true,
        staleAfterMs: LEASE_MS,
      });

      assert.deepEqual(
        [...released].sort((a, b) => a.id.localeCompare(b.id)),
        [
          { id: rows[0].id, type: 'greet' },
          { id: rows[1].id, type: null },
        ].sort((a, b) => a.id.localeCompare(b.id)),
      );
      assert.deepEqual(dropped, []);
      const [{ count }] = await knex(TABLE).whereNotNull('submitted_at').count({ count: '*' });
      assert.equal(Number(count), 0);
    });

    it('deletes, instead of releasing, submitted rows whose job type is not replayed', async function () {
      const [replayed, notReplayed] = ['greet', 'own-recovery'].map((type) => ({
        id: newId(),
        envelope: JSON.stringify(envelopeFor(type)),
        created_at: new Date(),
        available_at: new Date(),
        submitted_at: abandonedAt(),
      }));
      await knex(TABLE).insert([replayed, notReplayed]);

      const { released, dropped } = await outbox.releaseSubmitted({
        replays: (type) => type !== 'own-recovery',
        staleAfterMs: LEASE_MS,
      });

      assert.deepEqual(released, [{ id: replayed.id, type: 'greet' }]);
      assert.deepEqual(dropped, [{ id: notReplayed.id, type: 'own-recovery' }]);
      assert.deepEqual(
        (await knex(TABLE).select('id', 'submitted_at')).map(
          (row: { id: string; submitted_at: Date | null }) => [row.id, row.submitted_at],
        ),
        [[replayed.id, null]],
      );
    });
  });

  describe('JobsOutbox leases', function () {
    const LEASE_MS = 60_000;
    const submittedRow = (submittedAt: Date | null) => ({
      id: newId(),
      envelope: JSON.stringify(envelopeFor('greet')),
      created_at: new Date(),
      available_at: new Date(),
      submitted_at: submittedAt,
    });

    it('leaves a row renewed within the lease submitted', async function () {
      const fresh = submittedRow(new Date());
      await knex(TABLE).insert(fresh);

      const { released } = await outbox.releaseSubmitted({
        replays: () => true,
        staleAfterMs: LEASE_MS,
      });

      assert.deepEqual(released, []);
      assert.ok((await rowById(fresh.id))?.submitted_at, 'the row is still submitted');
    });

    it('renews the given submitted rows so they are not released', async function () {
      const held = submittedRow(abandonedAt());
      const abandoned = submittedRow(abandonedAt());
      const unsubmitted = submittedRow(null);
      await knex(TABLE).insert([held, abandoned, unsubmitted]);

      await outbox.renew([held.id, unsubmitted.id]);
      const { released } = await outbox.releaseSubmitted({
        replays: () => true,
        staleAfterMs: LEASE_MS,
      });

      assert.deepEqual(released, [{ id: abandoned.id, type: 'greet' }]);
      assert.ok((await rowById(held.id))?.submitted_at, 'the renewed row is still submitted');
      assert.equal(
        (await rowById(unsubmitted.id))?.submitted_at,
        null,
        'renewal does not submit a row',
      );
    });
  });

  describe('JobsOutbox.remove', function () {
    it('deletes only the given row', async function () {
      const keep = newId();
      const gone = newId();
      await outbox.insert({ id: keep, envelope: envelopeFor() });
      await outbox.insert({ id: gone, envelope: envelopeFor() });

      await outbox.remove(gone);

      assert.deepEqual(
        (await knex(TABLE).select('id')).map((row: { id: string }) => row.id),
        [keep],
      );
    });
  });

  describe('JobsOutbox.processNext', function () {
    it('forwards the exact id and envelope, then marks the row submitted on confirmed acceptance', async function () {
      const id = newId();
      const envelope = envelopeFor('greet', { name: 'Ada' });
      await outbox.insert({ id, envelope });
      const { created_at: storedCreatedAt } = await knex(TABLE)
        .select('created_at')
        .where('id', id)
        .first();

      const seen: BackendCall[] = [];
      const outcome = await outbox.processNext(
        async (claimedId, claimedEnvelope) => {
          seen.push({ id: claimedId, envelope: claimedEnvelope });
        },
        { retryDelayMs: TIMINGS.retryDelayMs },
      );

      assert.equal(outcome.status, 'delivered');
      assert.equal(outcome.type, 'greet');
      assert.equal(
        outcome.createdAt.getTime(),
        storedCreatedAt.getTime(),
        'the outcome carries when the row was written',
      );
      assert.equal(seen.length, 1);
      assert.equal(seen[0].id, id);
      assert.deepEqual(seen[0].envelope, envelope);
      const row = await knex(TABLE).select('submitted_at').where('id', id).first();
      assert.ok(row?.submitted_at, 'the row stays, marked submitted, until its job settles');
    });

    it('deletes the row on confirmed acceptance when it does not keep rows until they settle', async function () {
      const handOffOnly = new JobsOutbox({ knex, keepUntilSettled: false });
      const id = newId();
      await handOffOnly.insert({ id, envelope: envelopeFor() });

      const outcome = await handOffOnly.processNext(async () => {}, {
        retryDelayMs: TIMINGS.retryDelayMs,
      });

      assert.equal(outcome.status, 'delivered');
      assert.equal(await rowById(id), undefined);
    });

    it('retains a rejected row and moves its available_at forward', async function () {
      const id = newId();
      await outbox.insert({ id, envelope: envelopeFor() });
      const inserted = await rowById(id);
      assert.ok(inserted);
      const before = inserted.available_at;

      const outcome = await outbox.processNext(
        async () => {
          throw new Error('backend refused');
        },
        { retryDelayMs: 5000 },
      );

      assert.equal(outcome.status, 'failed');
      const bumped = await rowById(id);
      assert.ok(bumped);
      const after = bumped.available_at;
      assert.ok(
        after.getTime() > before.getTime(),
        'available_at is bumped past its original value',
      );
      assert.ok(after.getTime() > Date.now(), 'the bumped row is no longer eligible');
      assert.equal(await countRows(), 1, 'a rejected row is retained, never discarded');
    });

    it('stores a retry no later than its delay, so the relay never wakes before the row is eligible', async function () {
      const id = newId();
      await outbox.insert({ id, envelope: envelopeFor() });
      // MySQL rounds a fractional DATETIME, so 0.7s past a second would round up
      const requested = Math.floor(Date.now() / 1000) * 1000 + 700;
      const now = vi.spyOn(Date, 'now').mockReturnValue(requested);
      try {
        await outbox.processNext(
          async () => {
            throw new Error('backend refused');
          },
          { retryDelayMs: 5000 },
        );
      } finally {
        now.mockRestore();
      }

      const row = await rowById(id);
      assert.ok(row);
      assert.ok(row.available_at.getTime() <= requested + 5000);
    });

    it('does not claim a row that was already submitted', async function () {
      await knex(TABLE).insert({
        id: newId(),
        envelope: JSON.stringify(envelopeFor()),
        created_at: new Date(),
        available_at: new Date(),
        submitted_at: new Date(),
      });

      const outcome = await outbox.processNext(async () => {}, {
        retryDelayMs: TIMINGS.retryDelayMs,
      });

      assert.equal(outcome.status, 'idle');
    });

    it('reports idle when no row is eligible', async function () {
      const id = newId();
      await outbox.insert({ id, envelope: envelopeFor() });
      await outbox.processNext(
        async () => {
          throw new Error('refused');
        },
        { retryDelayMs: 60000 },
      );

      const outcome = await outbox.processNext(async () => {}, {
        retryDelayMs: TIMINGS.retryDelayMs,
      });
      assert.equal(outcome.status, 'idle');
    });

    it('reuses the same id and byte-identical envelope on a retry', async function () {
      const id = newId();
      const envelope = envelopeFor('greet', { name: 'Ada', nested: { a: [1, 2, 3] } });
      await outbox.insert({ id, envelope });

      const attempts: BackendCall[] = [];
      await outbox.processNext(
        async (claimedId, claimedEnvelope) => {
          attempts.push({ id: claimedId, envelope: claimedEnvelope });
          throw new Error('refused once');
        },
        { retryDelayMs: 60 },
      );

      await waitFor(async () => {
        const row = await rowById(id);
        return !!row && row.available_at.getTime() <= Date.now();
      });

      const outcome = await outbox.processNext(
        async (claimedId, claimedEnvelope) => {
          attempts.push({ id: claimedId, envelope: claimedEnvelope });
        },
        { retryDelayMs: 60 },
      );

      assert.equal(outcome.status, 'delivered');
      assert.equal(attempts.length, 2);
      assert.equal(attempts[0].id, attempts[1].id, 'the dispatch id is stable across retries');
      assert.equal(
        JSON.stringify(attempts[0].envelope),
        JSON.stringify(attempts[1].envelope),
        'the envelope is byte-identical across retries',
      );
      assert.deepEqual(attempts[1].envelope, envelope);
    });

    it('claims rows in (available_at, id) order', async function () {
      const now = Date.now();
      const rows = [
        { id: 'bbbbbbbbbbbbbbbbbbbbbbb2', at: new Date(now - 1000) },
        { id: 'aaaaaaaaaaaaaaaaaaaaaaa1', at: new Date(now - 1000) },
        { id: 'ccccccccccccccccccccccc3', at: new Date(now - 5000) },
      ];
      await knex(TABLE).insert(
        rows.map((r) => ({
          id: r.id,
          envelope: JSON.stringify(envelopeFor()),
          created_at: r.at,
          available_at: r.at,
        })),
      );

      const order: string[] = [];
      for (let i = 0; i < rows.length; i = i + 1) {
        const outcome = await outbox.processNext(
          async (claimedId) => {
            order.push(claimedId);
          },
          { retryDelayMs: TIMINGS.retryDelayMs },
        );
        assert.equal(outcome.status, 'delivered');
      }

      assert.deepEqual(order, [
        'ccccccccccccccccccccccc3',
        'aaaaaaaaaaaaaaaaaaaaaaa1',
        'bbbbbbbbbbbbbbbbbbbbbbb2',
      ]);
    });

    it('does not block a producer insert while a claim is held', async function () {
      // Several rows in a freshly truncated table, the shape under which MySQL
      // scans the table for the claim instead of walking the index. Dated in
      // the past so DATETIME rounding cannot push them past the single claim.
      const past = new Date(Date.now() - 2000);
      await knex(TABLE).insert(
        Array.from({ length: 12 }, () => ({
          id: newId(),
          envelope: JSON.stringify(envelopeFor()),
          created_at: past,
          available_at: past,
        })),
      );

      const held = Promise.withResolvers<void>();
      const gate = Promise.withResolvers<void>();
      const claiming = outbox.processNext(
        async () => {
          held.resolve();
          await gate.promise;
        },
        { retryDelayMs: TIMINGS.retryDelayMs },
      );
      await held.promise;

      // A dispatch from a request must commit while the relay is mid-submit,
      // so the insert is raced against a timeout rather than awaited bare: a
      // claim that locks the gap after the last row would hold this insert
      // until the submission ends, and here that never happens on its own.
      const insert = outbox.insert({ id: newId(), envelope: envelopeFor() });
      const result = await Promise.race([
        insert.then(() => 'inserted' as const),
        delay(1000).then(() => 'timed out' as const),
      ]);

      gate.resolve();
      await Promise.all([insert, claiming]);
      assert.equal(result, 'inserted', 'the insert committed while the claim was still held');
    });

    it('retries a row whose envelope does not decode and lets the rows behind it through', async function () {
      const corrupt = newId();
      const earlier = new Date(Date.now() - 5000);
      await knex(TABLE).insert({
        id: corrupt,
        envelope: '{not json',
        created_at: earlier,
        available_at: earlier,
      });
      const good = newId();
      await outbox.insert({ id: good, envelope: envelopeFor() });

      const submitted: string[] = [];
      const submit = async (claimedId: string) => {
        submitted.push(claimedId);
      };

      const first = await outbox.processNext(submit, { retryDelayMs: 60000 });
      assert.equal(first.status, 'failed');
      assert.equal(first.id, corrupt, 'the unreadable row is claimed first and reported');
      assert.match(String(first.error), /not JSON/, 'the decode error is the outcome error');
      assert.deepEqual(submitted, [], 'nothing is submitted for an unreadable row');

      const bumped = await rowById(corrupt);
      assert.ok(bumped, 'the unreadable row is retained');
      assert.ok(bumped.available_at.getTime() > Date.now(), 'and pushed back for a later retry');

      const second = await outbox.processNext(submit, { retryDelayMs: 60000 });
      assert.equal(second.status, 'delivered');
      assert.equal(second.id, good, 'the row behind it is delivered');
      assert.deepEqual(submitted, [good]);
    });
  });

  describe('OutboxRelay', function () {
    let relays: OutboxRelay[] = [];

    function makeRelay(backend: ReturnType<typeof makeBackend>, overrides = {}): OutboxRelay {
      const relay = new OutboxRelay({
        outbox,
        backend,
        logging: silentLogger,
        sentry: noopSentry,
        ...TIMINGS,
        ...overrides,
      });
      relays.push(relay);
      return relay;
    }

    beforeEach(function () {
      relays = [];
    });

    afterEach(async function () {
      await Promise.all(relays.map((relay) => relay.stop()));
    });

    it('delivers a committed row and marks it submitted', async function () {
      const id = newId();
      await outbox.insert({ id, envelope: envelopeFor() });

      const backend = makeBackend();
      makeRelay(backend).start();

      const delivered = await waitFor(() => backend.calls.length === 1);
      assert.ok(delivered, 'the relay forwarded the committed row');
      assert.equal(backend.calls[0].id, id);
      assert.ok(
        await waitFor(async () => (await countUnsubmitted()) === 0),
        'the delivered row is marked submitted',
      );
    });

    it('logs each hand-off with its dispatch id, job type and time spent in the outbox', async function () {
      const id = newId();
      await outbox.insert({ id, envelope: envelopeFor('greet') });

      const info: unknown[][] = [];
      const logging = { ...silentLogger, info: (...args: unknown[]) => info.push(args) };
      makeRelay(makeBackend(), { logging }).start();

      assert.ok(await waitFor(() => info.length === 1), 'the hand-off is logged');
      const [event, message] = info[0] as [
        {
          system: { event: string; dispatch_id: string; job_type: string; outbox_lag_ms: number };
        },
        string,
      ];
      assert.equal(event.system.event, 'jobs_outbox.handed_off');
      assert.equal(event.system.dispatch_id, id);
      assert.equal(event.system.job_type, 'greet');
      assert.ok(event.system.outbox_lag_ms >= 0);
      assert.equal(
        message,
        `[Jobs Outbox] Handed off greet (dispatch ${id}) after ${event.system.outbox_lag_ms}ms`,
      );
    });

    it('does not let a rejected row block the eligible rows behind it', async function () {
      const poison = newId();
      const good = newId();
      await outbox.insert({ id: poison, envelope: envelopeFor('poison') });
      await outbox.insert({ id: good, envelope: envelopeFor('good') });

      const backend = makeBackend();
      backend.on(async (id) => {
        if (id === poison) {
          throw new Error('poison always fails');
        }
      });
      makeRelay(backend).start();

      assert.ok(
        await waitFor(async () => Boolean((await rowById(good))?.submitted_at)),
        'the good row is delivered despite the poison row failing',
      );
      const poisonRow = await rowById(poison);
      assert.ok(poisonRow, 'the poison row is retained for a later retry');
      assert.equal(poisonRow.submitted_at, null, 'and is not marked submitted');
      assert.ok(
        backend.calls.some((call) => call.id === poison),
        'the poison row was attempted',
      );
    });

    it('delivers every pre-existing committed row (restart recovery)', async function () {
      const ids = Array.from({ length: 8 }, () => newId());
      await knex(TABLE).insert(
        ids.map((id) => ({
          id,
          envelope: JSON.stringify(envelopeFor()),
          created_at: new Date(),
          available_at: new Date(),
        })),
      );

      const backend = makeBackend();
      makeRelay(backend).start();

      assert.ok(
        await waitFor(async () => (await countUnsubmitted()) === 0),
        'a fresh relay drains rows that were committed before it started',
      );
      assert.deepEqual(backend.calls.map((c) => c.id).sort(), [...ids].sort());
    });

    it('two relays over the same table deliver each row exactly once without waiting on each other', async function () {
      const ids = Array.from({ length: 12 }, () => newId());
      await knex(TABLE).insert(
        ids.map((id) => ({
          id,
          envelope: JSON.stringify(envelopeFor()),
          created_at: new Date(),
          available_at: new Date(),
        })),
      );

      // Relay A holds its first submission open, so that row stays locked. With
      // plain FOR UPDATE relay B would queue behind it; SKIP LOCKED lets B
      // deliver every other row in the meantime.
      const gate = Promise.withResolvers<void>();
      const delivered: string[] = [];
      let held: string | undefined;
      const backendA = makeBackend();
      const backendB = makeBackend();
      backendA.on(async (id) => {
        if (held === undefined) {
          held = id;
          await gate.promise;
        }
        delivered.push(id);
      });
      backendB.on(async (id) => {
        delivered.push(id);
      });
      makeRelay(backendA, { submissionTimeoutMs: 10000 }).start();
      assert.ok(await waitFor(() => held !== undefined), 'relay A claimed a row and is holding it');
      makeRelay(backendB).start();

      assert.ok(
        await waitFor(async () => (await countUnsubmitted()) === 1),
        'relay B delivered every row relay A is not holding',
      );
      const heldId = held;
      assert.ok(heldId);
      assert.equal(delivered.length, ids.length - 1);
      assert.ok(!delivered.includes(heldId), 'the locked row was skipped, not taken over');

      gate.resolve();
      assert.ok(
        await waitFor(async () => (await countUnsubmitted()) === 0),
        'the held row is delivered once released',
      );
      assert.deepEqual(delivered.slice().sort(), [...ids].sort(), 'every row delivered once');
      assert.equal(new Set(delivered).size, delivered.length, 'no row delivered twice');
    });

    it('stop() waits out an in-flight submission', async function () {
      const id = newId();
      await outbox.insert({ id, envelope: envelopeFor() });

      const gate = Promise.withResolvers<void>();
      const backend = makeBackend();
      backend.on(async () => {
        await gate.promise;
      });
      const relay = makeRelay(backend);
      relay.start();

      assert.ok(await waitFor(() => backend.calls.length === 1), 'the submission started');

      let stopped = false;
      const stopping = relay.stop().then(() => {
        stopped = true;
      });
      await delay(100);
      assert.equal(stopped, false, 'stop() does not resolve while a submission is in flight');

      gate.resolve();
      await stopping;
      assert.equal(stopped, true);
      assert.equal(
        await countUnsubmitted(),
        0,
        'the in-flight submission completed and its row was marked submitted',
      );
    });
  });

  describe('dispatch end-to-end through the outbox', function () {
    let services: JobsService[] = [];

    function buildActiveService({
      queue,
      failFirst = false,
      run = async () => {},
      pollIntervalMs = TIMINGS.pollIntervalMs,
      leaseMs = 120_000,
    }: {
      queue?: string;
      failFirst?: boolean;
      run?: (job: GreetJob) => Promise<void | 'interrupted'>;
      pollIntervalMs?: number;
      leaseMs?: number;
    } = {}) {
      const backend = new RecordingBackend({ failFirst });
      const store = new JobsOutbox({ knex, keepUntilSettled: true });
      const relay = new OutboxRelay({
        outbox: store,
        backend,
        logging: silentLogger,
        sentry: noopSentry,
        ...TIMINGS,
        pollIntervalMs,
      });
      const tracker = new OutboxTracker({ store, logging: silentLogger });
      const service = new JobsService({
        backend,
        logging: silentLogger,
        sentry: noopSentry,
        outbox: { store, relay, tracker, leaseMs, pollIntervalMs },
      });
      const delivered: GreetJob[] = [];
      const handler = async (job: GreetJob) => {
        delivered.push(job);
        return run(job);
      };
      if (queue) {
        service.handle(GreetJob, handler, { queue, concurrency: 1 });
      } else {
        service.handle(GreetJob, handler);
      }
      services.push(service);
      return { service, backend, delivered };
    }

    beforeEach(function () {
      services = [];
    });

    afterEach(async function () {
      await Promise.all(services.map((service) => service.shutdown({ timeoutMs: 1000 })));
    });

    it('leaves a job another service is still running past the lease', async function () {
      const release = Promise.withResolvers<void>();
      const first = buildActiveService({ run: () => release.promise, leaseMs: 2000 });
      await first.service.start();
      await first.service.dispatch(new GreetJob({ name: 'Ada' }));
      assert.ok(
        await waitFor(() => first.delivered.length === 1),
        'the first service runs the job',
      );
      const submittedAt = async () =>
        (await knex(TABLE).select('submitted_at').first())?.submitted_at;
      const handedOffAt = await submittedAt();
      assert.ok(
        await waitFor(async () => (await submittedAt()) > handedOffAt),
        'the first service renews its row',
      );

      const second = buildActiveService({ leaseMs: 2000 });
      await second.service.start();
      await delay(4000);

      assert.equal(second.delivered.length, 0, 'the second service never takes the running job');
      assert.equal(first.delivered.length, 1, 'and nothing runs it a second time');
      release.resolve();
      assert.ok(
        await waitFor(async () => (await countRows()) === 0),
        'and the row goes once it settles',
      );
    });

    it("hands over a stopped service's job once the lease passes", async function () {
      const first = buildActiveService({ run: () => new Promise<void>(() => {}), leaseMs: 2000 });
      await first.service.start();
      await first.service.dispatch(new GreetJob({ name: 'Ada' }));
      assert.ok(
        await waitFor(() => first.delivered.length === 1),
        'the first service runs the job',
      );
      await first.service.shutdown({ timeoutMs: 10 });

      const second = buildActiveService({ leaseMs: 2000 });
      await second.service.start();

      assert.ok(
        await waitFor(() => second.delivered.length === 1, { timeoutMs: 8000 }),
        'the second service runs the abandoned job',
      );
    });

    it('commits a row on a plain dispatch and the relay delivers it', async function () {
      const { service, delivered } = buildActiveService();
      await service.start();

      await service.dispatch(new GreetJob({ name: 'Ada' }));

      assert.ok(await waitFor(() => delivered.length === 1), 'the dispatched job was delivered');
      assert.equal(delivered[0].name, 'Ada');
      assert.ok(
        await waitFor(async () => (await countRows()) === 0),
        'the delivered row is removed',
      );
    });

    it('keeps the row, marked submitted, while its job runs', async function () {
      const release = Promise.withResolvers<void>();
      const { service, delivered } = buildActiveService({ run: () => release.promise });
      await service.start();

      await service.dispatch(new GreetJob({ name: 'Ada' }));
      assert.ok(await waitFor(() => delivered.length === 1), 'the job started');
      // The job can start before the relay commits submitted_at, so wait for it
      assert.ok(
        await waitFor(async () => (await countRows()) === 1 && (await countUnsubmitted()) === 0),
        'the running job keeps its row, marked submitted',
      );
      release.resolve();

      assert.ok(
        await waitFor(async () => (await countRows()) === 0),
        'and its row is removed once it completes',
      );
    });

    it('removes the row when its job dies', async function () {
      const { service, delivered } = buildActiveService({
        run: async () => {
          throw new Error('boom');
        },
      });
      await service.start();

      await service.dispatch(new GreetJob({ name: 'Ada' }));

      assert.ok(await waitFor(() => delivered.length === 1), 'the job ran');
      assert.ok(await waitFor(async () => (await countRows()) === 0), 'a dead job leaves no row');
    });

    it('keeps the row of a job that was interrupted', async function () {
      // One lane slot, so once the second job settles the first has been processed
      const { service, delivered } = buildActiveService({
        queue: 'serial',
        run: async (job) => (job.name === 'interrupted' ? 'interrupted' : undefined),
      });
      await service.start();

      await service.dispatch(new GreetJob({ name: 'interrupted' }));
      await service.dispatch(new GreetJob({ name: 'finished' }));

      assert.ok(await waitFor(() => delivered.length === 2), 'both jobs ran');
      assert.ok(
        await waitFor(async () => (await countRows()) === 1),
        'the finished job removed its row',
      );
      const [row] = await knex(TABLE).select('envelope', 'submitted_at');
      assert.match(row.envelope, /interrupted/);
      assert.ok(row.submitted_at, 'the interrupted job keeps its row for a later hand-over');
    });

    it('hands over again, at start, a row a previous process had submitted', async function () {
      await knex(TABLE).insert({
        id: newId(),
        envelope: JSON.stringify(envelopeFor(GreetJob.type, { name: 'Ada' })),
        created_at: new Date(),
        available_at: new Date(),
        submitted_at: abandonedAt(),
      });
      const { service, delivered } = buildActiveService();

      await service.start();

      assert.ok(await waitFor(() => delivered.length === 1), 'the lost job ran again');
      assert.equal(delivered[0].name, 'Ada');
      assert.ok(
        await waitFor(async () => (await countRows()) === 0),
        'and its row is removed once it settles',
      );
    });

    it('rolls the row back with the caller transaction, so the job is never delivered', async function () {
      const { service, delivered } = buildActiveService();
      await service.start();

      await assert.rejects(
        knex.transaction(async (trx: Knex.Transaction) => {
          await service.dispatch(new GreetJob({ name: 'Rolled' }), { transacting: trx });
          throw new Error('roll back');
        }),
      );

      await delay(TIMINGS.pollIntervalMs * 4 + 50);
      assert.equal(delivered.length, 0, 'a rolled-back dispatch delivers nothing');
      assert.equal(await countRows(), 0, 'and leaves no row');
    });

    it('delivers once the caller transaction commits', async function () {
      const { service, delivered } = buildActiveService();
      await service.start();

      await knex.transaction(async (trx: Knex.Transaction) => {
        await service.dispatch(new GreetJob({ name: 'Committed' }), { transacting: trx });
      });

      assert.ok(await waitFor(() => delivered.length === 1), 'a committed dispatch is delivered');
      assert.equal(delivered[0].name, 'Committed');
    });

    it('delivers a committed dispatch without waiting for the poll', async function () {
      const { service, delivered } = buildActiveService({ pollIntervalMs: 60_000 });
      await service.start();

      await service.dispatch(new GreetJob({ name: 'Plain' }));
      await knex.transaction(async (trx: Knex.Transaction) => {
        await service.dispatch(new GreetJob({ name: 'Committed' }), { transacting: trx });
      });

      assert.ok(await waitFor(() => delivered.length === 2), 'both dispatches are delivered');
    });

    it('preserves the default lane end-to-end (no routing in the forwarded envelope)', async function () {
      const { service, backend, delivered } = buildActiveService();
      await service.start();

      await service.dispatch(new GreetJob({ name: 'Ada' }));

      assert.ok(await waitFor(() => delivered.length === 1));
      const forwarded = backend.calls.at(-1);
      assert.ok(forwarded);
      assert.equal(
        forwarded.envelope.payload.routing,
        undefined,
        'an unrouted job carries no routing',
      );
    });

    it('preserves a named lane end-to-end, including across a forced retry', async function () {
      const { service, backend, delivered } = buildActiveService({
        queue: 'greetings',
        failFirst: true,
      });
      await service.start();

      await service.dispatch(new GreetJob({ name: 'Ada' }));

      assert.ok(
        await waitFor(() => delivered.length === 1),
        'the job is delivered after the forced retry',
      );
      assert.ok(backend.calls.length >= 2, 'the first submission failed and was retried');
      assert.ok(
        backend.calls.every((call) => call.envelope.payload.routing?.queue === 'greetings'),
        'every attempt, retry included, preserves the named lane',
      );
    });
  });
  describe('init wiring', function () {
    // init() reuses the wrapper's instance, built from whatever config came
    // first, so each test loads its own copy of the wrapper.
    const wrapperPath = require.resolve('../../../core/server/services/jobs-service');
    let previousWrapper: NodeJS.Module | undefined;
    let wrapper: typeof jobsService;

    beforeEach(function () {
      previousWrapper = require.cache[wrapperPath];
      delete require.cache[wrapperPath];
      wrapper = require(wrapperPath);
    });

    afterEach(async function () {
      try {
        await wrapper.shutdown({ timeoutMs: 1000 });
      } finally {
        delete require.cache[wrapperPath];
        if (previousWrapper) {
          require.cache[wrapperPath] = previousWrapper;
        }
      }
    });

    const outboxDefaults = defaults.services.jobs.outbox;

    function initWithOutbox(keepUntilSettled: boolean) {
      const config = {
        get: (key: string) =>
          key === 'services:jobs:outbox'
            ? {
                ...outboxDefaults,
                enabled: true,
                keepUntilSettled,
                pollIntervalMs: TIMINGS.pollIntervalMs,
              }
            : undefined,
      };
      return wrapper.init({ knex, config });
    }

    async function startBlockedJob(keepUntilSettled: boolean) {
      const release = Promise.withResolvers<void>();
      const started = Promise.withResolvers<void>();
      const service = initWithOutbox(keepUntilSettled);
      service.handle(GreetJob, async () => {
        started.resolve();
        await release.promise;
      });
      await service.start();
      await service.dispatch(new GreetJob({ name: 'Ada' }));
      await started.promise;
      return { service, release };
    }

    it('deletes the row at hand-off by default', async function () {
      const { release } = await startBlockedJob(false);

      assert.ok(
        await waitFor(async () => (await countRows()) === 0),
        'the row is gone while its job still runs',
      );
      release.resolve();
    });

    it('with the flag off, deletes each row once, at hand-off', async function () {
      const deletes: string[] = [];
      const onQuery = ({ sql }: { sql: string }) => {
        if (/^delete from `jobs_outbox`/i.test(sql)) {
          deletes.push(sql);
        }
      };
      knex.on('query', onQuery);
      try {
        const settled = Promise.withResolvers<void>();
        const service = initWithOutbox(false);
        service.handle(GreetJob, async () => {
          settled.resolve();
        });
        await service.start();
        await service.dispatch(new GreetJob({ name: 'Ada' }));
        await settled.promise;
        await wrapper.shutdown({ timeoutMs: 1000 });
      } finally {
        knex.off('query', onQuery);
      }

      assert.equal(deletes.length, 1);
    });

    it('hands over again a newsletter send a stopped process left', async function () {
      await knex(TABLE).insert({
        id: newId(),
        envelope: JSON.stringify(envelopeFor(SendEmailJob.type, { emailId: 'e1' })),
        created_at: new Date(),
        available_at: new Date(),
        submitted_at: abandonedAt(),
      });
      const sent: SendEmailJob[] = [];
      const service = initWithOutbox(true);
      service.handle(SendEmailJob, async (job: SendEmailJob) => {
        sent.push(job);
      });

      await service.start();

      assert.ok(await waitFor(() => sent.length === 1), 'the send runs again');
      assert.equal(sent[0].emailId, 'e1');
    });

    it('leaves a row whose job type has no handler in this process for another one', async function () {
      await knex(TABLE).insert({
        id: newId(),
        envelope: JSON.stringify(envelopeFor('from-a-newer-version', {})),
        created_at: new Date(),
        available_at: new Date(),
      });
      const service = initWithOutbox(true);

      await service.start();
      await delay(TIMINGS.pollIntervalMs * 5);

      assert.equal(await countUnsubmitted(), 1, 'the row is neither handed over nor removed');
    });

    it('with the flag turned off, still hands over rows submitted while it was on', async function () {
      const id = newId();
      await knex(TABLE).insert({
        id,
        envelope: JSON.stringify(envelopeFor(GreetJob.type, { name: 'Ada' })),
        created_at: new Date(),
        available_at: new Date(),
        submitted_at: abandonedAt(),
      });
      const delivered: GreetJob[] = [];
      const service = initWithOutbox(false);
      service.handle(GreetJob, async (job: GreetJob) => {
        delivered.push(job);
      });

      await service.start();

      assert.ok(await waitFor(() => delivered.length === 1), 'the job runs');
      assert.ok(await waitFor(async () => (await countRows()) === 0), 'and its row is gone');
    });

    it('keeps the row until its job settles when keepUntilSettled is on', async function () {
      const { release } = await startBlockedJob(true);

      assert.ok(
        await waitFor(async () => (await countRows()) === 1 && (await countUnsubmitted()) === 0),
        'the running job keeps its row, marked submitted',
      );
      release.resolve();
      assert.ok(
        await waitFor(async () => (await countRows()) === 0),
        'and loses it once it settles',
      );
    });
  });
});

describe.runIf(!isMySQL)('Jobs outbox fallback (non-MySQL)', function () {
  beforeAll(testUtils.teardownDb);
  beforeAll(testUtils.setup());

  afterEach(async function () {
    await knex(TABLE).truncate();
  });

  it('with the flag enabled on SQLite, warns at start and uses the legacy path', async function () {
    assert.ok(DatabaseInfo.isSQLite(knex), 'this suite only runs on SQLite');

    const warnings: unknown[][] = [];
    const logging = {
      error() {},
      info() {},
      warn: (...args: unknown[]) => warnings.push(args),
    };
    const backend = new InMemoryJobsBackend();
    const delivered: GreetJob[] = [];
    const service = new JobsService({
      backend,
      logging,
      sentry: noopSentry,
      logOutboxUnavailable: true,
    });
    service.handle(GreetJob, async (job) => {
      delivered.push(job);
    });

    await service.start();
    assert.ok(
      warnings.some((args) => /outbox/i.test(String(args[0]))),
      'a warning is logged at start',
    );

    await service.dispatch(new GreetJob({ name: 'Ada' }));
    assert.ok(await waitFor(() => delivered.length === 1), 'the legacy path delivers the job');

    assert.equal(await countRows(), 0, 'the outbox table is left untouched');
    await service.shutdown({ timeoutMs: 1000 });
  });

  it('with the outbox inactive, a transacting dispatch runs after commit and not after rollback', async function () {
    const backend = new InMemoryJobsBackend();
    const delivered: GreetJob[] = [];
    const service = new JobsService({ backend, logging: silentLogger, sentry: noopSentry });
    service.handle(GreetJob, async (job) => {
      delivered.push(job);
    });
    await service.start();

    await knex.transaction(async (trx: Knex.Transaction) => {
      await service.dispatch(new GreetJob({ name: 'Committed' }), { transacting: trx });
      await delay(50);
      assert.equal(delivered.length, 0, 'nothing runs before the transaction commits');
    });
    assert.ok(await waitFor(() => delivered.length === 1), 'the job runs once committed');
    assert.equal(delivered[0].name, 'Committed');

    await assert.rejects(
      knex.transaction(async (trx: Knex.Transaction) => {
        await service.dispatch(new GreetJob({ name: 'Rolled' }), { transacting: trx });
        throw new Error('roll back');
      }),
    );
    await delay(50);
    assert.equal(delivered.length, 1, 'a rolled-back dispatch never runs');

    assert.equal(await countRows(), 0, 'the outbox table is left untouched');
    await service.shutdown({ timeoutMs: 1000 });
  });
});
