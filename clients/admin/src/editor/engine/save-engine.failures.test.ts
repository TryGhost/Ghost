import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deferred } from '@/utils/deferred';
import {
  AUTOSAVE_DEBOUNCE_MS,
  TIMED_SAVE_INTERVAL_MS,
  type ConfirmOutcome,
  type ReloadOptions,
  type SaveRequest,
} from './save-engine';
import {
  BASELINE,
  conflict,
  flush,
  FUTURE,
  hostLimit,
  notFound,
  PAST,
  setup,
  sessionInvalid,
  transport,
  unknown,
  validation,
  type Harness,
} from './__test-utils__/engine-harness';

/** What the conflict banner passes once the writer has chosen to discard. */
const DISCARD: ReloadOptions = { discardUnsaved: true };

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('createSaveEngine', () => {
  describe('a failed save keeps the post dirty and recoverable', () => {
    it.each([validation, hostLimit, transport, unknown])(
      'surfaces a $kind error to the dispatcher and still runs the pending explicit save',
      async (error) => {
        const h = setup();
        const failing = h.engine.dispatch('field');
        const explicit = h.engine.dispatch('explicit');

        await h.fail(error);
        await expect(failing).resolves.toEqual({ kind: 'failed', error, executedAs: 'field' });
        expect(h.snapshot.isDirty).toBe(true);
        expect(h.execute).toHaveBeenCalledTimes(2);
        expect(h.requests[1]).toMatchObject({ command: { kind: 'explicit' } });

        await h.succeed();
        await expect(explicit).resolves.toMatchObject({ kind: 'saved' });
      },
    );

    it('reports an error state until the next save starts', async () => {
      const h = setup();
      void h.engine.dispatch('explicit');
      await h.fail(transport);
      expect(h.engine.getState()).toEqual({ kind: 'error', intent: 'explicit', error: transport });

      void h.engine.dispatch('explicit');
      expect(h.engine.getState()).toEqual({ kind: 'preparing', intent: 'explicit' });
    });

    it('treats a rejected execute as an unknown error rather than swallowing it', async () => {
      const h = setup();
      const completion = h.engine.dispatch('explicit');
      const cause = new Error('network down');

      await h.reject(cause);

      await expect(completion).resolves.toEqual({
        kind: 'failed',
        error: { kind: 'unknown', message: 'network down', cause },
        executedAs: 'explicit',
      });
    });

    it('treats a rejected prepare as an unknown error before any IO starts', async () => {
      const h = setup();
      const cause = new Error('invalid candidate');
      h.prepare.mockRejectedValueOnce(cause);

      await expect(h.engine.dispatch('explicit')).resolves.toEqual({
        kind: 'failed',
        error: { kind: 'unknown', message: 'invalid candidate', cause },
        executedAs: 'explicit',
      });
      expect(h.execute).not.toHaveBeenCalled();
      expect(h.engine.getState()).toMatchObject({ kind: 'error', intent: 'explicit' });
    });

    it('fails on a typed prepare error with the kind prepare reported and no request sent', async () => {
      const h = setup();
      h.prepare.mockResolvedValueOnce({ ok: false, error: validation });

      await expect(h.engine.dispatch('explicit')).resolves.toEqual({
        kind: 'failed',
        error: validation,
        executedAs: 'explicit',
      });
      expect(h.execute).not.toHaveBeenCalled();
      expect(h.engine.getState()).toEqual({ kind: 'error', intent: 'explicit', error: validation });
      expect(h.snapshot.isDirty).toBe(true);
    });
  });

  describe('collisions', () => {
    // Two engines over the same post; the fake server accepts only the updated_at it last returned.
    it('gives the second writer a typed conflict that halts its automatic saves until it reloads', async () => {
      const server = { updatedAt: BASELINE };
      async function respond(h: Harness) {
        await flush();
        if (h.nextRequest().snapshot.updatedAt !== server.updatedAt) {
          await h.fail(conflict);
          return;
        }
        server.updatedAt = new Date(Date.parse(server.updatedAt) + 60000).toISOString();
        await h.succeed({ updatedAt: server.updatedAt });
      }
      const first = setup();
      const second = setup();

      void first.engine.dispatch('explicit');
      await respond(first);
      expect(first.snapshot.updatedAt).toBe(server.updatedAt);

      const explicit = second.engine.dispatch('explicit');
      await respond(second);
      await expect(explicit).resolves.toEqual({
        kind: 'failed',
        error: conflict,
        executedAs: 'explicit',
      });
      expect(second.engine.getState()).toEqual({
        kind: 'conflict',
        intent: 'explicit',
        error: conflict,
      });
      expect(second.snapshot).toMatchObject({ isDirty: true, updatedAt: BASELINE });

      await expect(second.engine.dispatch('autosave')).resolves.toEqual({
        kind: 'dropped',
        reason: 'conflict',
      });
      await expect(second.engine.dispatch('field')).resolves.toEqual({
        kind: 'dropped',
        reason: 'conflict',
      });
      await expect(second.engine.leaveRequested()).resolves.toBe('confirm');

      const retry = second.engine.dispatch('explicit');
      await flush();
      expect(second.execute).toHaveBeenCalledTimes(2);
      await respond(second);
      await expect(retry).resolves.toMatchObject({ kind: 'failed', error: conflict });

      second.patch({ updatedAt: server.updatedAt });
      void second.engine.dispatch('autosave');
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS);
      expect(second.execute).toHaveBeenCalledTimes(3);
      await respond(second);
      expect(second.engine.getState()).toEqual({ kind: 'idle' });
      expect(second.snapshot).toMatchObject({ isDirty: false, updatedAt: server.updatedAt });
    });

    it('sends no background or leave save while the caller knows the server is ahead', async () => {
      let behind = false;
      const h = setup({}, { behind: () => behind });

      void h.engine.dispatch('autosave');
      behind = true;
      await vi.advanceTimersByTimeAsync(TIMED_SAVE_INTERVAL_MS);
      expect(h.execute).not.toHaveBeenCalled();
      await expect(h.engine.dispatch('field')).resolves.toEqual({
        kind: 'dropped',
        reason: 'conflict',
      });
      await expect(h.engine.leaveRequested()).resolves.toBe('confirm');
      expect(h.execute).not.toHaveBeenCalled();
      expect(h.engine.getState()).toEqual({ kind: 'idle' });

      void h.engine.dispatch('explicit');
      await flush();
      expect(h.execute).toHaveBeenCalledTimes(1);
    });

    it('drops a save on leave that learns the server is ahead while it waits for the slug', async () => {
      let behind = false;
      const h = setup({}, { behind: () => behind });
      const release = h.holdSlugWork();

      const decision = h.engine.leaveRequested();
      await flush();
      behind = true;
      await release();

      await expect(decision).resolves.toBe('confirm');
      expect(h.execute).not.toHaveBeenCalled();
    });

    it('only lifts a conflict for a non-empty replacement collision token', async () => {
      const h = setup();
      void h.engine.dispatch('explicit');
      await h.fail(conflict);

      h.patch({ updatedAt: null });
      expect(h.engine.contentReloaded()).toBe(false);
      expect(h.engine.getState()).toEqual({
        kind: 'conflict',
        intent: 'explicit',
        error: conflict,
      });

      expect(h.engine.contentReloaded('not-a-date')).toBe(false);
      expect(h.engine.getState()).toEqual({
        kind: 'conflict',
        intent: 'explicit',
        error: conflict,
      });

      h.patch({ updatedAt: BASELINE });
      expect(h.engine.contentReloaded()).toBe(false);
      expect(h.engine.getState()).toEqual({
        kind: 'conflict',
        intent: 'explicit',
        error: conflict,
      });

      expect(h.engine.contentReloaded(FUTURE, undefined, DISCARD)).toBe(true);
      expect(h.engine.getState()).toEqual({ kind: 'idle' });
    });

    it.each([true, false])(
      'retains collision recovery after a retry fails with dirty=%s',
      async (isDirty) => {
        const h = setup({ isDirty });
        const first = h.engine.dispatch('publish');
        await h.fail(conflict);
        await first;
        const retry = h.engine.dispatch('explicit');
        await h.fail(transport);
        await expect(retry).resolves.toMatchObject({ kind: 'failed', error: transport });
        expect(h.engine.getState()).toEqual({
          kind: 'conflict',
          intent: 'publish',
          error: conflict,
        });
        await expect(h.engine.dispatch('field')).resolves.toEqual({
          kind: 'dropped',
          reason: 'conflict',
        });
        expect(h.engine.contentReloaded(FUTURE, undefined, DISCARD)).toBe(true);
        h.patch({ updatedAt: FUTURE });
        expect(h.engine.getState()).toEqual({ kind: 'idle' });
      },
    );

    it('refuses reload during preparation, execution and reauth, then retains recovery on abandonment', async () => {
      const h = setup({ isDirty: false });
      const first = h.engine.dispatch('publish');
      await h.fail(conflict);
      await first;
      const release = h.holdSlugWork();
      const retry = h.engine.dispatch('explicit');
      expect(h.engine.contentReloaded(FUTURE)).toBe(false);
      await release();
      expect(h.engine.contentReloaded(FUTURE)).toBe(false);
      await h.fail(sessionInvalid);
      expect(h.engine.contentReloaded(FUTURE)).toBe(false);
      h.engine.reauthAbandoned();
      await expect(retry).resolves.toMatchObject({ kind: 'failed', error: sessionInvalid });
      expect(h.engine.getPendingSave()).toBeNull();
      expect(h.engine.getState()).toEqual({ kind: 'conflict', intent: 'publish', error: conflict });
      expect(h.engine.contentReloaded(FUTURE)).toBe(true);
    });

    it('never replaces unsaved work behind a held collision unless the writer chose to discard it', async () => {
      const h = setup({ isDirty: true });
      void h.engine.dispatch('explicit');
      await h.fail(conflict);
      const adopt = vi.fn();

      expect(h.engine.contentReloaded(FUTURE, adopt)).toBe(false);
      expect(adopt).not.toHaveBeenCalled();
      expect(h.engine.getState()).toEqual({
        kind: 'conflict',
        intent: 'explicit',
        error: conflict,
      });

      expect(h.engine.contentReloaded(FUTURE, adopt, DISCARD)).toBe(true);
      expect(adopt).toHaveBeenCalledTimes(1);
    });

    it('refuses a copy read before the writer’s latest edit, collision and confirmation or not', async () => {
      const h = setup({ isDirty: true });
      const readAtVersion = h.snapshot.version;
      h.edit();
      void h.engine.dispatch('explicit');
      await h.fail(conflict);
      const adopt = vi.fn();

      expect(h.engine.contentReloaded(FUTURE, adopt, { readAtVersion })).toBe(false);
      expect(h.engine.contentReloaded(FUTURE, adopt, { ...DISCARD, readAtVersion })).toBe(false);
      expect(adopt).not.toHaveBeenCalled();
      expect(h.engine.getState()).toEqual({
        kind: 'conflict',
        intent: 'explicit',
        error: conflict,
      });

      expect(
        h.engine.contentReloaded(FUTURE, adopt, { ...DISCARD, readAtVersion: h.snapshot.version }),
      ).toBe(true);
      expect(adopt).toHaveBeenCalledTimes(1);
    });

    it('replaces a post still clean when the copy lands, however its edit version moved', () => {
      const h = setup({ isDirty: false });
      const readAtVersion = h.snapshot.version;
      // A change that leaves nothing unsaved, as a re-emitted body does.
      h.patch({ version: readAtVersion + 1 });

      expect(h.engine.contentReloaded(FUTURE, undefined, { readAtVersion })).toBe(true);
    });

    it('replaces unsaved work without a collision only when the writer chose to discard it', () => {
      const h = setup({ isDirty: true });
      expect(h.engine.contentReloaded(FUTURE)).toBe(false);
      expect(h.engine.contentReloaded(FUTURE, undefined, { discardUnsaved: true })).toBe(true);
      expect(h.engine.getState()).toEqual({ kind: 'idle' });
    });

    it('retires a validation hold belonging to the document replaced after conflict', async () => {
      const h = setup();
      const first = h.engine.dispatch('explicit');
      await h.fail(conflict);
      await first;
      h.prepare.mockResolvedValueOnce({ ok: false, error: validation });
      await expect(h.engine.dispatch('explicit')).resolves.toMatchObject({
        kind: 'failed',
        error: validation,
      });
      expect(h.engine.getState().kind).toBe('conflict');
      expect(h.engine.contentReloaded(FUTURE, undefined, DISCARD)).toBe(true);
      h.patch({ updatedAt: FUTURE });
      expect(h.engine.getPendingSave()?.blockedBy).toBeNull();
      const save = h.engine.dispatch('field');
      await h.succeed();
      await expect(save).resolves.toMatchObject({ kind: 'saved' });
    });

    it('does not reload a post deleted during a collision retry', async () => {
      const h = setup();
      const first = h.engine.dispatch('explicit');
      await h.fail(conflict);
      await first;
      const retry = h.engine.dispatch('explicit');
      await h.fail(notFound);
      await retry;
      const adopt = vi.fn();
      expect(h.engine.contentReloaded(FUTURE, adopt)).toBe(false);
      expect(adopt).not.toHaveBeenCalled();
      expect(h.engine.getState()).toEqual({ kind: 'halted', error: notFound });
    });

    it('adopts the replacement before recovery subscribers edit or dispatch', async () => {
      const h = setup();
      const first = h.engine.dispatch('explicit');
      await h.fail(conflict);
      await first;
      let save: ReturnType<typeof h.engine.dispatch> | undefined;
      const stop = h.engine.subscribe((state) => {
        if (state.kind === 'idle') {
          stop();
          expect(h.snapshot.updatedAt).toBe(FUTURE);
          h.edit();
          save = h.engine.dispatch('explicit');
        }
      });
      expect(
        h.engine.contentReloaded(
          FUTURE,
          () => {
            h.patch({ updatedAt: FUTURE, isDirty: false });
            const nestedAdopt = vi.fn();
            expect(h.engine.contentReloaded(FUTURE, nestedAdopt)).toBe(false);
            expect(nestedAdopt).not.toHaveBeenCalled();
          },
          DISCARD,
        ),
      ).toBe(true);
      await h.succeed();
      await expect(save).resolves.toMatchObject({ kind: 'saved' });
      expect(h.requests[1].snapshot).toMatchObject({ version: 2, updatedAt: FUTURE });
    });

    it('preserves disposal and dispatches triggered inside document adoption', async () => {
      for (const dispose of [true, false]) {
        const h = setup();
        const first = h.engine.dispatch('explicit');
        await h.fail(conflict);
        await first;
        let save: ReturnType<typeof h.engine.dispatch> | undefined;
        expect(
          h.engine.contentReloaded(
            FUTURE,
            () => {
              h.patch({ updatedAt: FUTURE });
              if (dispose) {
                h.engine.dispose();
              } else {
                save = h.engine.dispatch('explicit');
              }
            },
            DISCARD,
          ),
        ).toBe(!dispose);
        if (dispose) {
          expect(h.engine.getState()).toEqual({ kind: 'disposed' });
        } else {
          await h.succeed();
          await expect(save).resolves.toMatchObject({ kind: 'saved' });
          expect(h.requests[1].snapshot.updatedAt).toBe(FUTURE);
          expect(h.maxConcurrent()).toBe(1);
        }
      }
    });

    it('replaces a clean post without a collision, but never one holding unsaved work', () => {
      const h = setup({ isDirty: true });
      const adopt = vi.fn();

      expect(h.engine.contentReloaded(FUTURE, adopt)).toBe(false);
      expect(adopt).not.toHaveBeenCalled();

      h.patch({ isDirty: false });
      expect(h.engine.contentReloaded(FUTURE, adopt)).toBe(true);
      expect(adopt).toHaveBeenCalledTimes(1);
      expect(h.engine.getState()).toEqual({ kind: 'idle' });
    });

    it('waits for a save in flight before replacing a clean post without a collision', async () => {
      const h = setup();
      const save = h.engine.dispatch('explicit');
      await flush();
      h.patch({ isDirty: false });

      expect(h.engine.contentReloaded(FUTURE)).toBe(false);
      await h.succeed();
      await expect(save).resolves.toMatchObject({ kind: 'saved' });
      expect(h.engine.contentReloaded(FUTURE)).toBe(true);
    });

    it('drops queued background work on a conflict and keeps the content dirty', async () => {
      const h = setup();
      void h.engine.dispatch('explicit');
      await flush();
      h.edit();
      const autosave = h.engine.dispatch('autosave');

      await h.fail(conflict);
      await expect(autosave).resolves.toEqual({ kind: 'dropped', reason: 'conflict' });
      await vi.advanceTimersByTimeAsync(TIMED_SAVE_INTERVAL_MS);
      expect(h.execute).toHaveBeenCalledTimes(1);
      expect(h.snapshot).toMatchObject({ isDirty: true, version: 2 });
    });

    it('never auto-retries a pending explicit save against the stale baseline', async () => {
      const h = setup();
      void h.engine.dispatch('field');
      const explicit = h.engine.dispatch('explicit');

      await h.fail(conflict);
      await expect(explicit).resolves.toEqual({ kind: 'dropped', reason: 'conflict' });
      expect(h.execute).toHaveBeenCalledTimes(1);
      expect(h.engine.getState()).toEqual({ kind: 'conflict', intent: 'field', error: conflict });

      void h.engine.dispatch('explicit');
      await flush();
      expect(h.execute).toHaveBeenCalledTimes(2);
    });

    it('drains a publish with the updated_at the preceding save reconciled', async () => {
      const h = setup();
      void h.engine.dispatch('field');
      const publish = h.engine.dispatch('publish');

      await h.succeed({ updatedAt: '2026-09-02T12:30:00.000Z' });
      expect(h.requests[1]).toMatchObject({
        command: { kind: 'publish' },
        snapshot: { updatedAt: '2026-09-02T12:30:00.000Z' },
      });

      await h.succeed();
      await expect(publish).resolves.toMatchObject({ kind: 'saved', executedAs: 'publish' });
    });

    it('fails a past-scheduled explicit save whose changed publish time the server rejects', async () => {
      const h = setup({ status: 'scheduled', publishedAt: PAST });
      const explicit = h.engine.dispatch('explicit');
      await h.fail(validation);

      await expect(explicit).resolves.toEqual({
        kind: 'failed',
        error: validation,
        executedAs: 'explicit',
      });
      expect(h.snapshot).toMatchObject({ isDirty: true, status: 'scheduled', publishedAt: PAST });
      expect(h.engine.getState()).toEqual({ kind: 'error', intent: 'explicit', error: validation });
    });
  });

  describe('a request that may have committed although it failed', () => {
    const LANDED_AT = '2026-09-02T11:30:00.000Z';

    function landed(prepared: SaveRequest) {
      return {
        id: prepared.snapshot.id ?? 'post-1',
        status: prepared.target.status,
        updatedAt: LANDED_AT,
      };
    }

    function confirming(...answers: Array<'landed' | 'absent' | ConfirmOutcome>) {
      return vi.fn((prepared: SaveRequest): Promise<ConfirmOutcome> => {
        const answer = answers.shift() ?? 'absent';
        if (answer === 'landed') {
          return Promise.resolve({ ok: true, result: landed(prepared) });
        }
        return Promise.resolve(answer === 'absent' ? { ok: true, result: null } : answer);
      });
    }

    it.each([transport, unknown])(
      'reads a $kind failure back before the next request and sends the token it landed at',
      async (error) => {
        const confirm = confirming('landed');
        const h = setup({}, { confirm });
        void h.engine.dispatch('explicit');
        await h.fail(error);
        expect(confirm).not.toHaveBeenCalled();

        h.edit();
        const next = h.engine.dispatch('explicit');
        await flush();

        expect(confirm).toHaveBeenCalledWith(h.requests[0], expect.any(AbortSignal));
        expect(h.reconcile).toHaveBeenCalledWith(h.requests[0], landed(h.requests[0]));
        expect(h.requests[1].snapshot.updatedAt).toBe(LANDED_AT);
        await h.succeed();
        await expect(next).resolves.toMatchObject({ kind: 'saved' });

        h.edit();
        void h.engine.dispatch('explicit');
        await h.succeed();
        expect(confirm).toHaveBeenCalledTimes(1);
      },
    );

    it('drops a background save whose content the landed write already carried', async () => {
      const h = setup({}, { confirm: confirming('landed') });
      void h.engine.dispatch('field');
      await h.fail(transport);

      const next = h.engine.dispatch('field');
      await flush();

      await expect(next).resolves.toEqual({ kind: 'dropped', reason: 'clean' });
      expect(h.execute).toHaveBeenCalledTimes(1);
      expect(h.snapshot).toMatchObject({ isDirty: false, updatedAt: LANDED_AT });
      expect(h.engine.getState()).toEqual({ kind: 'idle' });
    });

    it('sends the held token when the server does not hold the write', async () => {
      const confirm = confirming('absent');
      const h = setup({}, { confirm });
      void h.engine.dispatch('explicit');
      await h.fail(transport);

      void h.engine.dispatch('explicit');
      await h.succeed();

      expect(h.reconcile).toHaveBeenCalledTimes(1);
      expect(h.requests[1].snapshot.updatedAt).toBe(BASELINE);
      expect(confirm).toHaveBeenCalledTimes(1);
    });

    it('reads back inside the single request in flight', async () => {
      const read = deferred<ConfirmOutcome>();
      const h = setup({}, { confirm: vi.fn(() => read.promise) });
      void h.engine.dispatch('explicit');
      await h.fail(transport);

      void h.engine.dispatch('explicit');
      await flush();
      h.edit();
      void h.engine.dispatch('field');

      expect(h.engine.getState()).toEqual({
        kind: 'preparing',
        intent: 'explicit',
        pending: 'field',
      });
      expect(h.execute).toHaveBeenCalledTimes(1);

      read.resolve({ ok: true, result: null });
      await h.succeed();
      expect(h.maxConcurrent()).toBe(1);
    });

    it('fails the next request with the error the read met, and reads back again after it', async () => {
      const confirm = confirming({ ok: false, error: transport }, 'landed');
      const h = setup({}, { confirm });
      void h.engine.dispatch('explicit');
      await h.fail(transport);

      await expect(h.engine.dispatch('explicit')).resolves.toEqual({
        kind: 'failed',
        error: transport,
        executedAs: 'explicit',
      });
      expect(h.execute).toHaveBeenCalledTimes(1);

      void h.engine.dispatch('explicit');
      await flush();
      expect(confirm).toHaveBeenCalledTimes(2);
      expect(h.requests[1].snapshot.updatedAt).toBe(LANDED_AT);
    });

    it.each([validation, hostLimit, conflict])(
      'never reads back a request the server refused with $kind',
      async (error) => {
        const confirm = confirming('landed');
        const h = setup({}, { confirm });
        void h.engine.dispatch('explicit');
        await h.fail(error);

        void h.engine.dispatch('explicit');
        await flush();

        expect(confirm).not.toHaveBeenCalled();
      },
    );

    it('never reads back a create, whose id it never learned', async () => {
      const confirm = confirming('landed');
      const h = setup({ id: null, updatedAt: null }, { confirm });
      void h.engine.dispatch('explicit');
      await h.fail(transport);

      void h.engine.dispatch('explicit');
      await flush();

      expect(confirm).not.toHaveBeenCalled();
      expect(h.execute).toHaveBeenCalledTimes(2);
    });
  });
});
