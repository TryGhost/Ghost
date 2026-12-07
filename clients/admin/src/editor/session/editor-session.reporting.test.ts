import { afterEach, describe, expect, it, vi } from 'vitest';
import { ServerUnreachableError, SessionExpiredError } from '@tryghost/admin-x-framework/errors';
import { DEFAULT_TITLE } from '@/editor/engine/save-engine';
import {
  body,
  record,
  sessionHarness,
  updateCollision,
} from '@/editor/session/__test-utils__/session-harness';
import type { EditorSaveFailure, EditorLeaveConfirmation } from './editor-session';

function reporting(...args: Parameters<typeof sessionHarness>) {
  const failures: EditorSaveFailure[] = [];
  const leaves: EditorLeaveConfirmation[] = [];
  const [options = {}, hooks] = args;
  const harness = sessionHarness(
    {
      ...options,
      onSaveFailed: (failure) => failures.push(failure),
      onLeaveConfirmed: (leave) => leaves.push(leave),
    },
    hooks,
  );
  return { ...harness, failures, leaves };
}

describe('createEditorSession reporting', () => {
  it('reports a failed update with the post id and its persisted status', async () => {
    const collision = updateCollision();
    const { session, failures } = reporting(
      { record: record({ status: 'published' }) },
      { failUpdateWith: collision },
    );
    session.patchTitle('Edited');

    await session.dispatchExplicit();

    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({
      command: { kind: 'explicit', requiresRevision: true, requiresReconfirmation: false },
      // Core's reason, not the transport's summary of the request.
      error: {
        kind: 'conflict',
        message: 'Saving failed! Someone else is editing this post.',
        cause: collision,
      },
      persisted: true,
      postId: 'abc123',
      status: 'published',
    });
    expect(typeof failures[0].durationMs).toBe('number');
  });

  it('reports a create that answered with nothing as unpersisted', async () => {
    const { session, failures, create } = reporting();
    create.mockResolvedValueOnce(undefined as never);
    session.patchTitle('New');

    await session.dispatchExplicit();

    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({
      error: { kind: 'unknown', message: 'Couldn’t save this post.' },
      persisted: false,
      postId: null,
      status: 'draft',
    });
  });

  it('reports an expired session only once re-authentication is abandoned', async () => {
    const { session, failures } = reporting(
      { record: record() },
      { failUpdateWith: new SessionExpiredError(new Response(null, { status: 401 }), undefined) },
    );
    session.patchTitle('Edited');
    const completion = session.dispatchExplicit();
    await vi.waitFor(() => expect(session.getState().kind).toBe('reauth-pending'));
    expect(failures).toEqual([]);

    session.reauthAbandoned();
    await completion;

    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ error: { kind: 'session-invalid' } });
  });

  it('reports a leave the writer has to confirm with why the post is dirty', async () => {
    const { session, leaves } = reporting(
      { record: record({ status: 'published' }) },
      { failUpdateWith: updateCollision() },
    );
    session.setBaseline(record().lexical);
    session.patchLexical(body('Hello and more'));
    await session.dispatchExplicit();

    expect(await session.leaveRequested()).toBe('confirm');

    // A body this short is reported by offset only.
    const edit: unknown = expect.objectContaining({ before: '', live: '', other: '' });
    expect(leaves).toEqual([
      {
        postId: 'abc123',
        status: 'published',
        engineState: 'conflict',
        reasons: ['POST_HAS_ERROR', 'SCRATCH_DIVERGED_FROM_SECONDARY'],
        dirtyFields: ['lexical'],
        bodyDiff: { saved: edit, baseline: edit },
      },
    ]);
  });

  it('reports nothing for a leave decided after the session was disposed', async () => {
    const { session, leaves } = reporting(
      { record: record({ status: 'published' }) },
      { failUpdateWith: updateCollision() },
    );
    session.patchTitle('Edited');
    await session.dispatchExplicit();

    const pending = session.leaveRequested();
    session.dispose();

    expect(await pending).toBe('confirm');
    expect(leaves).toEqual([]);
  });

  it('routes a throwing leave reporter to onError and still answers', async () => {
    const onError = vi.fn();
    const { session } = sessionHarness(
      {
        record: record({ status: 'published' }),
        onError,
        onLeaveConfirmed: () => {
          throw new Error('reporter down');
        },
      },
      { failUpdateWith: updateCollision() },
    );
    session.patchTitle('Edited');
    await session.dispatchExplicit();
    onError.mockClear();

    expect(await session.leaveRequested()).toBe('confirm');

    expect(onError).toHaveBeenCalledWith(new Error('reporter down'));
  });

  it('reports nothing for a leave that loses nothing', async () => {
    const { session, leaves } = reporting({ record: record() });

    expect(await session.leaveRequested()).toBe('proceed');

    expect(leaves).toEqual([]);
  });

  it('reports a draft disposed with a title but an untitled slug', () => {
    const onError = vi.fn();
    const { session } = sessionHarness({
      record: record({ title: 'A real title', slug: 'untitled-2' }),
      onError,
    });

    session.dispose();
    session.dispose();

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(new Error('Draft post has title set with untitled slug'), {
      extra: { slug: 'untitled-2', title: 'A real title' },
    });
  });

  it.each([
    ['the default title', { title: DEFAULT_TITLE, slug: 'untitled' }],
    ['a matching slug', { title: 'A real title', slug: 'a-real-title' }],
    ['a published post', { title: 'A real title', slug: 'untitled', status: 'published' as const }],
  ])('reports nothing on dispose for %s', (_label, fields) => {
    const onError = vi.fn();
    const { session } = sessionHarness({ record: record(fields), onError });

    session.dispose();

    expect(onError).not.toHaveBeenCalled();
  });
});

describe('createEditorSession unsaved age', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('counts from the edit that left the document unsaved until a save leaves nothing unsaved', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { session } = reporting({ record: record(), baseline: record().lexical });
    expect(session.unsavedFor()).toBeNull();

    session.patchLexical(body('First'));
    vi.advanceTimersByTime(90_000);
    session.patchLexical(body('First and second'));
    expect(session.unsavedFor()).toBe(90_000);

    await session.dispatchExplicit();
    expect(session.unsavedFor()).toBeNull();
  });

  it('counts only what was typed while a save was out once that save lands', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { session } = reporting(
      { record: record(), baseline: record().lexical },
      {
        duringSave: () => {
          vi.advanceTimersByTime(5_000);
          session.patchLexical(body('Typed while saving'));
          vi.advanceTimersByTime(400);
          // The age runs from the first of these, not the last.
          session.patchLexical(body('Typed while saving, and more'));
          vi.advanceTimersByTime(600);
        },
      },
    );
    session.patchLexical(body('Saved words'));
    vi.advanceTimersByTime(20 * 60_000);

    await session.dispatchExplicit();

    expect(session.unsavedFor()).toBe(1_000);
  });

  it('counts a publish-time edit made while a save was out as unsaved from then', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { session } = reporting(
      { record: record(), baseline: record().lexical },
      {
        duringSave: () => {
          vi.advanceTimersByTime(5_000);
          session.editPublishedAt('2030-01-01T10:00:00.000Z');
          vi.advanceTimersByTime(2_000);
        },
      },
    );
    session.patchLexical(body('Saved words'));
    vi.advanceTimersByTime(60_000);

    await session.dispatchExplicit();

    expect(session.unsavedFor()).toBe(2_000);
  });

  it('counts a slug edit begun while a save was out as unsaved from then', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { session } = reporting(
      { record: record(), baseline: record().lexical },
      {
        generateSlug: () => new Promise<string>(() => {}),
        duringSave: () => {
          vi.advanceTimersByTime(5_000);
          void session.editSlug('A new slug');
          vi.advanceTimersByTime(3_000);
        },
      },
    );
    session.patchLexical(body('Saved words'));
    vi.advanceTimersByTime(60_000);

    await session.dispatchExplicit();

    expect(session.unsavedFor()).toBe(3_000);
  });

  it('counts from the first edit after a save whose lost answer is read back as landed', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    let seen: number | null | undefined;
    const { session } = reporting(
      { record: record(), baseline: record().lexical },
      {
        failAfterCommitWith: (count) => (count === 1 ? new ServerUnreachableError() : undefined),
        duringSave: () => {
          seen = session.unsavedFor();
        },
      },
    );
    session.patchLexical(body('Sent, answer lost'));
    await session.dispatchExplicit();
    vi.advanceTimersByTime(60_000);
    session.patchLexical(body('Sent, answer lost, then more'));
    vi.advanceTimersByTime(30_000);

    // The next save reads the first back as landed, before it sends its own.
    await session.dispatchExplicit();

    expect(seen).toBe(30_000);
  });

  it('starts each save afresh, so an edit during one does not age the next', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    let saves = 0;
    const { session } = reporting(
      { record: record(), baseline: record().lexical },
      {
        duringSave: () => {
          saves += 1;
          vi.advanceTimersByTime(1_000);
          session.patchLexical(body(`Typed during save ${saves}`));
          vi.advanceTimersByTime(2_000);
        },
      },
    );
    session.patchLexical(body('First'));
    await session.dispatchExplicit();
    vi.advanceTimersByTime(600_000);
    await session.dispatchExplicit();

    expect(session.unsavedFor()).toBe(2_000);
  });

  it('counts nothing once a reload or revert leaves nothing unsaved', () => {
    const { session } = reporting({ record: record(), baseline: record().lexical });
    session.patchLexical(body('Discarded'));
    expect(session.unsavedFor()).not.toBeNull();

    session.recordReloaded(record({ updated_at: '2026-01-02T00:00:00.000Z' }), {
      discardUnsaved: true,
    });

    expect(session.unsavedFor()).toBeNull();
  });

  it('saves a draft field save when asked for one to wait on', async () => {
    const { session } = reporting({ record: record(), baseline: record().lexical });
    session.patchLexical(body('Flushed'));
    await expect(session.saveField()).resolves.toMatchObject({
      kind: 'saved',
      executedAs: 'field',
    });
  });

  it('keeps counting canvas work a settings save left for Update', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const published = record({ status: 'published', published_at: '2025-12-01T00:00:00.000Z' });
    const { session } = reporting({ record: published, baseline: published.lexical });
    session.patchLexical(body('Unsaved canvas work'));
    vi.advanceTimersByTime(40 * 60_000);
    session.patchFields({ featured: true });

    session.commitSettings();
    await vi.waitFor(() => expect(session.getState().kind).toBe('idle'));

    expect(session.getSaveSnapshot().isDirty).toBe(true);
    expect(session.unsavedFor()).toBeGreaterThanOrEqual(40 * 60_000);
  });
});
