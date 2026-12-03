import { describe, expect, it } from 'vitest';
import { ServerUnreachableError } from '@tryghost/admin-x-framework/errors';
import { buildLexicalParagraph } from '@tryghost/test-data';
import {
  body,
  LOADED_AT,
  record,
  sessionHarness,
  updateCollision,
} from '@/editor/session/__test-utils__/session-harness';
import type { EditorRecord } from './projection';

const THEIR_SAVE_AT = '2026-01-02T00:00:00.000Z';
const LATER_SAVE_AT = '2026-01-03T00:00:00.000Z';

describe('createEditorSession', () => {
  it('adopts a refetched record without re-baselining', () => {
    const { session } = sessionHarness({ record: record() });
    const edited = body('Unsaved edit');

    session.setBaseline(record().lexical);
    session.patchLexical(edited);
    const accepted = session.recordRefetched(record());

    expect(accepted).toBe(true);
    expect(session.getSaveSnapshot().isDirty).toBe(true);
  });

  it('treats a refetched title that differs only by whitespace as unchanged', () => {
    const { session } = sessionHarness({ record: record({ title: 'Hello' }) });
    session.setBaseline(record().lexical);

    session.recordRefetched(record({ title: 'Hello ' }));

    expect(session.getSaveSnapshot()).toMatchObject({
      title: 'Hello',
      isDirty: false,
      titleDirty: false,
    });
  });

  it('knows a later version of its own post from the one it holds', () => {
    const { session } = sessionHarness({ record: record() });

    expect(session.isBehind(record())).toBe(false);
    expect(session.isBehind(record({ updated_at: THEIR_SAVE_AT }))).toBe(true);
    expect(session.isBehind(record({ id: 'another-post', updated_at: THEIR_SAVE_AT }))).toBe(false);
  });

  it('finds no later version while its own save is out, which may be that version', async () => {
    const committedAt = '2026-01-01T00:00:01.000Z';
    let whileSaving: boolean | undefined;
    const { session } = sessionHarness(
      { record: record(), baseline: record().lexical },
      {
        duringSave: () => {
          whileSaving = session.isBehind(record({ updated_at: committedAt }));
        },
      },
    );
    session.patchTitle('My title');

    expect(await session.dispatchExplicit()).toMatchObject({ kind: 'saved' });
    expect(whileSaving).toBe(false);
    expect(session.isBehind(record({ updated_at: committedAt }))).toBe(false);
    expect(session.isBehind(record({ updated_at: THEIR_SAVE_AT }))).toBe(true);
  });

  it('finds no later version in the copy its own save left when that save’s answer was lost', async () => {
    const { session, state } = sessionHarness(
      { record: record(), baseline: record().lexical },
      { failAfterCommitWith: () => new ServerUnreachableError() },
    );
    session.patchTitle('My title');

    expect(await session.dispatchExplicit()).toMatchObject({ kind: 'failed' });
    expect(session.isBehind(state.acknowledged)).toBe(false);
    expect(session.isBehind({ ...state.acknowledged, title: 'Their title' })).toBe(true);
  });

  it('still finds its own lost-answer save after a read-back fails, and none once one lands', async () => {
    let readFails = true;
    const { session, state } = sessionHarness(
      { record: record(), baseline: record().lexical },
      {
        failAfterCommitWith: (saveCount) =>
          saveCount === 1 ? new ServerUnreachableError() : undefined,
        read: (acknowledged) =>
          readFails ? Promise.reject(new ServerUnreachableError()) : Promise.resolve(acknowledged),
      },
    );
    session.patchTitle('My title');
    await session.dispatchExplicit();
    const landed = state.acknowledged;

    session.patchTitle('My title, longer');
    expect(await session.dispatchExplicit()).toMatchObject({ kind: 'failed' });
    expect(session.isBehind(landed)).toBe(false);

    readFails = false;
    expect(await session.dispatchExplicit()).toMatchObject({ kind: 'saved' });
    expect(session.isBehind(state.acknowledged)).toBe(false);
    expect(session.isBehind({ ...state.acknowledged, updated_at: THEIR_SAVE_AT })).toBe(true);
  });

  it('reloads over unsaved work only when the writer chose to discard it', () => {
    const { session } = sessionHarness({ record: record(), baseline: record().lexical });
    const later = record({ title: 'Their title', updated_at: THEIR_SAVE_AT });
    session.patchTitle('My title');

    expect(session.recordReloaded(later)).toBe(false);
    expect(session.getSaveSnapshot()).toMatchObject({ title: 'My title', isDirty: true });

    expect(session.recordReloaded(later, { discardUnsaved: true })).toBe(true);
    expect(session.getSaveSnapshot()).toMatchObject({
      title: 'Their title',
      updatedAt: THEIR_SAVE_AT,
      isDirty: false,
    });
  });

  describe('a refetch of a version this session did not load', () => {
    const theirs = () =>
      record({
        title: 'Their title',
        lexical: buildLexicalParagraph('Their words'),
        custom_excerpt: 'Their summary',
        status: 'published',
        published_at: THEIR_SAVE_AT,
        updated_at: THEIR_SAVE_AT,
      });

    it('keeps the loaded token and saved copy under unsaved work, so the next save collides', async () => {
      const { session, state } = sessionHarness(
        { record: record(), baseline: record().lexical },
        { failUpdateWith: updateCollision() },
      );
      session.patchTitle('My title');
      session.patchLexical(body('My words'));

      expect(session.recordRefetched(theirs())).toBe(false);
      expect(session.getSaveSnapshot()).toMatchObject({
        updatedAt: LOADED_AT,
        status: 'draft',
        title: 'My title',
        isDirty: true,
      });
      expect(session.getFields().custom_excerpt).toBeNull();

      await session.dispatchExplicit();

      expect(state.updates[0].payload).toMatchObject({
        updated_at: LOADED_AT,
        title: 'My title',
        status: 'draft',
      });
      expect(session.getState().kind).toBe('conflict');
      expect(session.getFields().title).toBe('My title');
      expect(session.getLiveLexical()).toBe(JSON.stringify(body('My words')));
    });

    it('leaves a clean session clean and unsaved', async () => {
      const { session, state } = sessionHarness({ record: record(), baseline: record().lexical });
      const before = session.getView();

      expect(session.recordRefetched(theirs())).toBe(false);
      await Promise.resolve();

      expect(session.getView()).toEqual({ ...before, newerVersionAvailable: true });
      expect(session.getSaveSnapshot()).toMatchObject({
        updatedAt: LOADED_AT,
        status: 'draft',
        isDirty: false,
      });
      expect(session.getView().pendingSave).toBeNull();
      expect(state.updates).toHaveLength(0);
      expect(await session.leaveRequested()).toBe('proceed');
    });

    it('sends the loaded token when the first edit after it saves', async () => {
      const { session, state } = sessionHarness({ record: record(), baseline: record().lexical });

      session.recordRefetched(theirs());
      session.patchLexical(body('My words'));
      await session.dispatchExplicit();

      expect(state.updates[0].payload.updated_at).toBe(LOADED_AT);
    });

    it('sends the token of its own last save rather than the newer one', async () => {
      const { session, state } = sessionHarness({ record: record(), baseline: record().lexical });
      session.patchLexical(body('Saved words'));
      await session.dispatchExplicit();
      const ownSave = state.acknowledged.updated_at;

      expect(session.recordRefetched(theirs())).toBe(false);
      session.patchLexical(body('More words'));
      await session.dispatchExplicit();

      expect(state.updates[1].payload.updated_at).toBe(ownSave);
    });

    it('keeps the saved copy it loaded', () => {
      const { session } = sessionHarness({ record: record(), baseline: record().lexical });
      session.patchTitle('My title');

      session.recordRefetched(theirs());
      session.patchTitle('Hello');

      expect(session.isDirty()).toBe(false);
    });

    it('recognizes a read of its own save once that save has landed', async () => {
      let ownSave: EditorRecord | undefined;
      let adoptedInFlight: boolean | undefined;
      const built = sessionHarness(
        { record: record(), baseline: record().lexical },
        {
          acknowledge: (acknowledged) => {
            ownSave = acknowledged;
            // The read reached the server after the write, and this tab before its answer.
            adoptedInFlight = built.session.recordRefetched(acknowledged);
            return acknowledged;
          },
        },
      );

      built.session.patchLexical(body('Saved words'));
      await built.session.dispatchExplicit();

      expect(adoptedInFlight).toBe(false);
      expect(built.session.getSaveSnapshot().updatedAt).toBe(ownSave?.updated_at);
      expect(built.session.recordRefetched(ownSave!)).toBe(true);
      expect(built.session.isDirty()).toBe(false);
    });

    describe('offers their version', () => {
      it('only while nothing is unsaved', () => {
        const { session } = sessionHarness({ record: record(), baseline: record().lexical });
        session.patchTitle('My title');

        expect(session.recordRefetched(theirs())).toBe(false);
        expect(session.getView().newerVersionAvailable).toBe(false);

        session.patchTitle('Hello');

        expect(session.getView().newerVersionAvailable).toBe(true);
      });

      it('not for a read of its own save while that save is under way', async () => {
        const offered: boolean[] = [];
        const built = sessionHarness(
          { record: record(), baseline: record().lexical },
          {
            acknowledge: (acknowledged) => {
              built.session.recordRefetched(acknowledged);
              offered.push(built.session.getView().newerVersionAvailable);
              return acknowledged;
            },
          },
        );

        await built.session.dispatchExplicit();

        expect(offered).toEqual([false]);
        expect(built.session.getView().newerVersionAvailable).toBe(false);
      });

      it.each([
        ['an older version', record({ updated_at: '2025-12-31T23:59:59.000Z' })],
        ['a malformed token', record({ updated_at: 'not-a-date' })],
        ['another post', record({ id: 'someone-else', updated_at: THEIR_SAVE_AT })],
      ])('not for a read of %s', (_label, read) => {
        const { session } = sessionHarness({ record: record(), baseline: record().lexical });

        expect(session.recordRefetched(read)).toBe(false);
        expect(session.getView().newerVersionAvailable).toBe(false);
      });

      it('until a reload brings the session to it', () => {
        const { session } = sessionHarness({ record: record(), baseline: record().lexical });
        session.recordRefetched(theirs());
        expect(session.getView().newerVersionAvailable).toBe(true);

        expect(session.recordReloaded(theirs())).toBe(true);

        expect(session.getView()).toMatchObject({
          title: 'Their title',
          isDirty: false,
          newerVersionAvailable: false,
        });
        expect(session.getSaveSnapshot().updatedAt).toBe(THEIR_SAVE_AT);
      });

      it('until the session holds the latest version a read carried', () => {
        const { session } = sessionHarness({ record: record(), baseline: record().lexical });
        session.recordRefetched(record({ updated_at: LATER_SAVE_AT }));
        session.recordRefetched(theirs());

        expect(session.recordReloaded(theirs())).toBe(true);

        expect(session.getView().newerVersionAvailable).toBe(true);
      });

      it('until a save is answered at it or later', async () => {
        const { session } = sessionHarness(
          { record: record(), baseline: record().lexical },
          { acknowledge: (acknowledged) => ({ ...acknowledged, updated_at: LATER_SAVE_AT }) },
        );
        session.recordRefetched(theirs());
        expect(session.getView().newerVersionAvailable).toBe(true);

        session.patchLexical(body('My words'));
        await session.dispatchExplicit();

        expect(session.getView()).toMatchObject({ isDirty: false, newerVersionAvailable: false });
      });

      it('and gives way to the collision once the writer edits instead', async () => {
        const { session } = sessionHarness(
          { record: record(), baseline: record().lexical },
          { failUpdateWith: updateCollision() },
        );
        session.recordRefetched(theirs());
        expect(session.getView().newerVersionAvailable).toBe(true);

        session.patchLexical(body('My words'));
        expect(session.getView().newerVersionAvailable).toBe(false);
        await session.dispatchExplicit();

        expect(session.getState().kind).toBe('conflict');
        expect(session.getView().newerVersionAvailable).toBe(false);
      });

      it('and never reloads it over unsaved work', () => {
        const { session } = sessionHarness({ record: record(), baseline: record().lexical });
        session.patchLexical(body('My words'));
        session.recordRefetched(theirs());

        expect(session.recordReloaded(theirs())).toBe(false);

        expect(session.getLiveLexical()).toBe(JSON.stringify(body('My words')));
        expect(session.getSaveSnapshot()).toMatchObject({ updatedAt: LOADED_AT, isDirty: true });
      });
    });
  });

  describe('a read at the held version with another writer’s alt text and caption', () => {
    const mine = () =>
      record({
        feature_image: 'https://example.com/content/images/hills.png',
        feature_image_alt: 'My alt',
        feature_image_caption: 'My caption',
      });
    // Core stores both beside the post, so their edit left the token as it was.
    const theirs = () => ({
      ...mine(),
      feature_image_alt: 'Their alt',
      feature_image_caption: 'Their caption',
    });

    it('adopts both while the writer has not touched them, and sends them on', async () => {
      const { session, state } = sessionHarness({ record: mine(), baseline: mine().lexical });

      expect(session.recordRefetched(theirs())).toBe(true);

      expect(session.getFields()).toMatchObject({
        feature_image_alt: 'Their alt',
        feature_image_caption: 'Their caption',
      });
      expect(session.isDirty()).toBe(false);

      session.patchLexical(body('My words'));
      await session.dispatchExplicit();

      expect(state.updates[0].payload).toMatchObject({
        feature_image_alt: 'Their alt',
        feature_image_caption: 'Their caption',
      });
    });

    it.each([
      { edited: 'feature_image_alt', untouched: 'feature_image_caption' },
      { edited: 'feature_image_caption', untouched: 'feature_image_alt' },
    ] as const)(
      'keeps the $edited the writer edited, and adopts the $untouched',
      async ({ edited, untouched }) => {
        const { session, state } = sessionHarness({ record: mine(), baseline: mine().lexical });
        session.patchFeatureImage({ [edited]: 'Mine, edited' });

        session.recordRefetched(theirs());

        expect(session.getFields()[edited]).toBe('Mine, edited');
        expect(session.getFields()[untouched]).toBe(theirs()[untouched]);

        await session.dispatchExplicit();

        expect(state.updates[0].payload).toMatchObject({
          [edited]: 'Mine, edited',
          [untouched]: theirs()[untouched],
        });
      },
    );
  });

  it.each([
    ['has no collision token', null],
    ['has a malformed collision token', 'not-a-date'],
    ['is older', '2025-12-31T23:59:59.000Z'],
  ])('ignores a refetched record that %s', (_label, updatedAt) => {
    const { session } = sessionHarness({ record: record() });
    session.patchTitle('My title');

    const accepted = session.recordRefetched(
      record({ title: 'Stale title', status: 'published', updated_at: updatedAt }),
    );

    expect(accepted).toBe(false);
    expect(session.getSaveSnapshot()).toMatchObject({
      title: 'My title',
      status: 'draft',
      updatedAt: LOADED_AT,
    });
  });

  it('offers a refetched record as a newer version while it holds no collision token', () => {
    const { session } = sessionHarness({ record: record({ updated_at: null }) });

    const accepted = session.recordRefetched(record({ status: 'published' }));

    expect(accepted).toBe(false);
    expect(session.getSaveSnapshot()).toMatchObject({ status: 'draft', updatedAt: '' });
    expect(session.getView().newerVersionAvailable).toBe(true);
  });

  it('collides instead of saving without a token over a newer version it has read', async () => {
    const { session, state } = sessionHarness({ record: record({ updated_at: null }) });
    session.recordRefetched(record({ updated_at: '2026-01-02T00:00:00.000Z' }));

    session.patchLexical(body('Mine'));
    expect(await session.dispatchExplicit()).toMatchObject({
      kind: 'failed',
      error: { kind: 'conflict' },
    });
    expect(state.updates).toHaveLength(0);

    expect(
      session.recordReloaded(record({ updated_at: '2026-01-02T00:00:00.000Z' }), {
        discardUnsaved: true,
      }),
    ).toBe(true);
    session.patchLexical(body('Written on top of theirs'));
    await session.dispatchExplicit();

    expect(state.updates[0].payload.updated_at).toBe('2026-01-02T00:00:00.000Z');
  });

  it('adopts a read of the held instant written another way, keeping the token as held', async () => {
    const { session, state } = sessionHarness({ record: record(), baseline: record().lexical });

    const accepted = session.recordRefetched(
      record({ status: 'published', updated_at: '2026-01-01T00:00:00Z' }),
    );
    session.patchLexical(body('Edited'));
    await session.dispatchExplicit();

    expect(accepted).toBe(true);
    expect(state.updates[0].payload).toMatchObject({
      status: 'published',
      updated_at: LOADED_AT,
    });
  });

  it('ignores a refetch that lands after the session was disposed', () => {
    const { session } = sessionHarness({ record: record() });
    session.dispose();

    const accepted = session.recordRefetched(record({ status: 'published' }));

    expect(accepted).toBe(false);
    expect(session.getSaveSnapshot()).toMatchObject({
      status: 'draft',
      updatedAt: LOADED_AT,
    });
  });

  it('replaces the document when the writer reloads it', async () => {
    const { session } = sessionHarness({ record: record() }, { failUpdateWith: updateCollision() });
    const reloaded = record({
      title: 'Their title',
      lexical: buildLexicalParagraph('Their words'),
      updated_at: '2026-01-02T00:00:00.000Z',
    });

    session.setBaseline(record().lexical);
    session.patchLexical(body('Unsaved edit'));
    await session.dispatchExplicit();
    expect(session.recordReloaded(reloaded, { discardUnsaved: true })).toBe(true);
    session.setBaseline(reloaded.lexical);

    const snapshot = session.getSaveSnapshot();
    expect(snapshot.isDirty).toBe(false);
    expect(snapshot.title).toBe('Their title');
    expect(snapshot.updatedAt).toBe('2026-01-02T00:00:00.000Z');
    expect(session.getLiveLexical()).toBe(reloaded.lexical);
  });

  it('keeps a reload available after a collision retry fails with a transport error', async () => {
    const hooks = { failUpdateWith: updateCollision() as Error };
    const { session } = sessionHarness({ record: record(), baseline: record().lexical }, hooks);
    session.patchTitle('My unsaved title');
    await session.dispatchExplicit();
    hooks.failUpdateWith = new TypeError('Failed to fetch');
    await session.dispatchExplicit();

    expect(session.getView().pendingSave?.blockedBy?.kind).toBe('conflict');
    expect(
      session.recordReloaded(
        record({ title: 'Server title', updated_at: '2026-01-02T00:00:00.000Z' }),
        { discardUnsaved: true },
      ),
    ).toBe(true);
    expect(session.getView()).toMatchObject({
      title: 'Server title',
      isDirty: false,
      pendingSave: null,
    });
    session.dispose();
  });

  it('publishes the recovered document before subscribers can edit it', async () => {
    const { session } = sessionHarness(
      { record: record(), baseline: record().lexical },
      { failUpdateWith: updateCollision() },
    );
    session.patchTitle('Unsaved old title');
    await session.dispatchExplicit();
    const reloaded = record({
      title: 'Recovered title',
      slug: 'recovered-title',
      status: 'published',
      updated_at: '2026-01-02T00:00:00.000Z',
    });
    let recovered = false;
    session.subscribe(() => {
      if (recovered || session.getState().kind !== 'idle') {
        return;
      }
      recovered = true;
      expect(session.getSaveSnapshot()).toMatchObject({
        title: reloaded.title,
        status: reloaded.status,
        updatedAt: reloaded.updated_at,
      });
      expect(session.getView().pendingSave).toBeNull();
      session.patchTitle('Edited after recovery');
    });

    expect(session.recordReloaded(reloaded, { discardUnsaved: true })).toBe(true);
    expect(recovered).toBe(true);
    expect(session.getFields().title).toBe('Edited after recovery');
    expect(session.getView().pendingSave).toMatchObject({ blockedBy: null });
    session.dispose();
  });

  it('notifies leave-guard subscribers when a reload clears unsaved work', async () => {
    const { session } = sessionHarness({ record: record() }, { failUpdateWith: updateCollision() });
    session.patchTitle('My unsaved title');
    await session.dispatchExplicit();
    expect(session.isDirty()).toBe(true);
    const seen: boolean[] = [];
    session.subscribe(() => seen.push(session.isDirty()));

    expect(
      session.recordReloaded(record({ updated_at: '2026-01-02T00:00:00.000Z' }), {
        discardUnsaved: true,
      }),
    ).toBe(true);

    expect(session.isDirty()).toBe(false);
    expect(seen.at(-1)).toBe(false);
    expect(await session.leaveRequested()).toBe('proceed');
  });

  it('sends the reloaded collision token on the next save', async () => {
    const { session, state } = sessionHarness(
      { record: record() },
      { failUpdateWith: updateCollision() },
    );

    session.patchLexical(body('Mine'));
    await session.dispatchExplicit();
    expect(
      session.recordReloaded(record({ updated_at: '2026-01-02T00:00:00.000Z' }), {
        discardUnsaved: true,
      }),
    ).toBe(true);
    session.patchLexical(body('Written on top of theirs'));
    await session.dispatchExplicit();

    expect(state.updates[1].payload.updated_at).toBe('2026-01-02T00:00:00.000Z');
  });

  it('leaves the conflict state once the document has been reloaded', async () => {
    const { session } = sessionHarness({ record: record() }, { failUpdateWith: updateCollision() });

    session.patchLexical(body('Mine'));
    await session.dispatchExplicit();
    expect(session.getState().kind).toBe('conflict');

    const accepted = session.recordReloaded(record({ updated_at: '2026-01-02T00:00:00.000Z' }), {
      discardUnsaved: true,
    });

    expect(accepted).toBe(true);
    expect(session.getState().kind).toBe('idle');
  });

  describe('refuses a copy read before the writer’s latest edit', () => {
    const theirs = () => record({ title: 'Their title', updated_at: THEIR_SAVE_AT });

    it('when the edit has met a collision since the read began', async () => {
      const { session } = sessionHarness(
        { record: record(), baseline: record().lexical },
        { failUpdateWith: updateCollision() },
      );
      const readAtVersion = session.getSaveSnapshot().version;
      session.patchLexical(body('Typed after the tab opened'));
      await session.dispatchExplicit();
      expect(session.getState().kind).toBe('conflict');

      expect(session.recordReloaded(theirs(), { readAtVersion })).toBe(false);

      expect(session.getLiveLexical()).toBe(JSON.stringify(body('Typed after the tab opened')));
      expect(session.getSaveSnapshot()).toMatchObject({ updatedAt: LOADED_AT, isDirty: true });
      expect(session.getState().kind).toBe('conflict');
    });

    it('when the writer confirmed a discard of what came before it', () => {
      const { session } = sessionHarness({ record: record(), baseline: record().lexical });
      session.patchLexical(body('Confirmed away'));
      const readAtVersion = session.getSaveSnapshot().version;
      session.patchLexical(body('Typed while the read was out'));

      expect(session.recordReloaded(theirs(), { discardUnsaved: true, readAtVersion })).toBe(false);
      expect(session.getLiveLexical()).toBe(JSON.stringify(body('Typed while the read was out')));
    });

    it('but replaces what the writer confirmed when nothing came after', () => {
      const { session } = sessionHarness({ record: record(), baseline: record().lexical });
      session.patchLexical(body('Confirmed away'));
      const readAtVersion = session.getSaveSnapshot().version;

      expect(session.recordReloaded(theirs(), { discardUnsaved: true, readAtVersion })).toBe(true);
      expect(session.getView()).toMatchObject({ title: 'Their title', isDirty: false });
    });
  });

  it('keeps the conflict while the reload brings back the token the server rejected', async () => {
    const { session } = sessionHarness({ record: record() }, { failUpdateWith: updateCollision() });

    session.patchLexical(body('Mine'));
    await session.dispatchExplicit();

    const accepted = session.recordReloaded(
      record({
        title: 'Their title',
        lexical: buildLexicalParagraph('Their words'),
        updated_at: LOADED_AT,
      }),
      { discardUnsaved: true },
    );

    expect(accepted).toBe(false);
    expect(session.getState().kind).toBe('conflict');
    expect(session.getSaveSnapshot().title).toBe('Hello');
    expect(session.getLiveLexical()).toBe(JSON.stringify(body('Mine')));
  });

  it('accepts a reload at the token of a refetch it refused after the rejected save', async () => {
    const { session } = sessionHarness({ record: record() }, { failUpdateWith: updateCollision() });
    const newer = record({
      title: 'Their title',
      lexical: buildLexicalParagraph('Their words'),
      updated_at: '2026-01-02T00:00:00.000Z',
    });

    session.patchLexical(body('Mine'));
    await session.dispatchExplicit();
    expect(session.recordRefetched(newer)).toBe(false);
    expect(session.getState().kind).toBe('conflict');

    expect(session.recordReloaded(newer, { discardUnsaved: true })).toBe(true);
    expect(session.getState().kind).toBe('idle');
    expect(session.getSaveSnapshot().title).toBe('Their title');
    expect(session.getLiveLexical()).toBe(newer.lexical);
  });

  it.each([
    ['has no collision token', null],
    ['has a malformed collision token', 'not-a-date'],
    ['is older', '2025-12-31T23:59:59.000Z'],
  ])('keeps local content when the reloaded record %s', (_label, updatedAt) => {
    const { session } = sessionHarness({ record: record() });
    session.patchTitle('My title');
    session.patchLexical(body('My words'));

    const accepted = session.recordReloaded(
      record({
        title: 'Their title',
        lexical: buildLexicalParagraph('Their words'),
        updated_at: updatedAt,
      }),
      { discardUnsaved: true },
    );

    expect(accepted).toBe(false);
    expect(session.getSaveSnapshot().title).toBe('My title');
    expect(session.getLiveLexical()).toBe(JSON.stringify(body('My words')));
  });

  it('follows the reloaded record when it derives the next slug', async () => {
    const { session, state } = sessionHarness(
      { record: record() },
      { failUpdateWith: updateCollision() },
    );

    session.patchLexical(body('Mine'));
    await session.dispatchExplicit();
    expect(
      session.recordReloaded(
        record({
          title: 'Their title',
          slug: 'their-slug',
          updated_at: '2026-01-02T00:00:00.000Z',
        }),
        { discardUnsaved: true },
      ),
    ).toBe(true);
    session.patchLexical(body('Written on top of theirs'));
    await session.dispatchExplicit();

    // Reloaded title and slug agree, so the save keeps their slug rather than
    // regenerating one from the title this session opened with.
    expect(state.updates[1].payload.slug).toBe('their-slug');
  });

  it('moves the edit version when the document is replaced', async () => {
    const { session } = sessionHarness({ record: record() }, { failUpdateWith: updateCollision() });
    session.patchLexical(body('Mine'));
    await session.dispatchExplicit();
    const before = session.getSaveSnapshot().version;

    expect(
      session.recordReloaded(record({ updated_at: '2026-01-02T00:00:00.000Z' }), {
        discardUnsaved: true,
      }),
    ).toBe(true);

    expect(session.getSaveSnapshot().version).toBeGreaterThan(before);
  });

  it('ignores a reload that lands after the session was disposed', () => {
    const { session } = sessionHarness({ record: record() });

    session.dispose();
    session.recordReloaded(record({ title: 'Their title' }));

    expect(session.getSaveSnapshot().title).toBe('Hello');
  });

  it('ignores a reload of a different post', () => {
    const { session } = sessionHarness({ record: record() });

    const accepted = session.recordReloaded(
      record({
        id: 'someone-else',
        title: 'Not this one',
        updated_at: '2026-01-02T00:00:00.000Z',
      }),
      { discardUnsaved: true },
    );

    expect(accepted).toBe(false);
    expect(session.getSaveSnapshot().title).toBe('Hello');
  });
});

// The surface remounts a render after the document is replaced; what the outgoing one
// reports would otherwise be saved under the new version token.
describe('createEditorSession document epoch', () => {
  const theirs = () =>
    record({
      title: 'Their title',
      lexical: buildLexicalParagraph('Their body'),
      custom_excerpt: 'Their excerpt',
      updated_at: THEIR_SAVE_AT,
    });

  it('never sends a body the outgoing surface reports after a reload under the new version', async () => {
    const { session, state } = sessionHarness({ record: record(), baseline: record().lexical });
    const outgoing = session.documentEpoch();

    expect(session.recordReloaded(theirs())).toBe(true);
    expect(session.patchLexical(body('Hello, and a late keystroke'), outgoing)).toBe(false);
    await session.dispatchExplicit();

    expect(session.getLiveLexical()).toBe(theirs().lexical);
    expect(session.getSaveSnapshot().isDirty).toBe(false);
    expect(state.updates).toHaveLength(1);
    expect(state.updates[0].payload.lexical).toBe(theirs().lexical);
  });

  it('drops the outgoing surface’s title, excerpt, title commit, feature image and baseline reports', () => {
    const { session } = sessionHarness({ record: record(), baseline: record().lexical });
    const outgoing = session.documentEpoch();
    session.recordReloaded(theirs());

    expect(session.patchTitle('Hello, and a late keystroke', outgoing)).toBe(false);
    expect(session.patchFeatureImage({ feature_image_caption: 'An old caption' }, outgoing)).toBe(
      false,
    );
    expect(session.patchExcerpt('An excerpt from the old copy', outgoing)).toBe(false);
    expect(session.commitTitle('Hello, and a late keystroke', outgoing)).toBe(false);
    expect(session.setBaseline(record().lexical, outgoing)).toBe(false);
    expect(session.baselineFailed(outgoing)).toBe(false);

    expect(session.getFields()).toMatchObject({
      title: 'Their title',
      custom_excerpt: 'Their excerpt',
      feature_image_caption: null,
    });
    // The old baseline never reached the new copy, so the old body typed back in
    // is an edit rather than a match for it.
    session.patchLexical(body('Hello'), session.documentEpoch());
    expect(session.getSaveSnapshot().isDirty).toBe(true);
  });

  it('keeps the mounted surface current through saves, refetches and refused reloads', async () => {
    const { session } = sessionHarness({ record: record(), baseline: record().lexical });
    const loaded = session.documentEpoch();

    session.patchLexical(body('Mine'), loaded);
    await session.dispatchExplicit();
    expect(
      session.recordRefetched(record({ updated_at: session.getSaveSnapshot().updatedAt ?? '' })),
    ).toBe(true);
    expect(session.patchLexical(body('Mine, after a refetch'), loaded)).toBe(true);

    // Refused: the work is unsaved and the writer did not discard it.
    expect(session.recordReloaded(record({ updated_at: LATER_SAVE_AT }))).toBe(false);
    expect(session.patchLexical(body('Mine, after a refused reload'), loaded)).toBe(true);

    expect(
      session.recordReloaded(record({ updated_at: LATER_SAVE_AT }), { discardUnsaved: true }),
    ).toBe(true);
    expect(session.patchLexical(body('Mine, from the replaced copy'), loaded)).toBe(false);
  });

  it('moves once a restored revision is persisted, and drops the outgoing surface’s report', async () => {
    const { session } = sessionHarness({ record: record(), baseline: record().lexical });
    const outgoing = session.documentEpoch();
    const restored = buildLexicalParagraph('A restored revision');

    expect(
      await session.restoreRevision({
        lexical: restored,
        title: 'Restored',
        custom_excerpt: null,
        feature_image: null,
        feature_image_alt: null,
        feature_image_caption: null,
      }),
    ).toBe(true);
    expect(session.patchLexical(body('Hello, and a late keystroke'), outgoing)).toBe(false);

    expect(session.getLiveLexical()).toBe(restored);
    expect(session.getSaveSnapshot().isDirty).toBe(false);
  });

  it('drops what the outgoing surface reports while the restore is saving', async () => {
    const restored = buildLexicalParagraph('A restored revision');
    let reported: boolean[] = [];
    const { session } = sessionHarness(
      { record: record(), baseline: record().lexical },
      {
        duringSave: () => {
          const outgoing = session.documentEpoch();
          reported = [
            session.patchLexical(body('Hello, and an upload finishing'), outgoing),
            session.patchFeatureImage({ feature_image: 'https://example.com/late.png' }, outgoing),
          ];
        },
      },
    );

    expect(
      await session.restoreRevision({
        lexical: restored,
        title: 'Restored',
        custom_excerpt: null,
        feature_image: null,
        feature_image_alt: null,
        feature_image_caption: null,
      }),
    ).toBe(true);

    expect(reported).toEqual([false, false]);
    expect(session.getLiveLexical()).toBe(restored);
    expect(session.getFields().feature_image).toBeNull();
    expect(session.getSaveSnapshot().isDirty).toBe(false);
  });

  it('keeps the body the surface reports while a restore that then fails is saving, and forgets it by the next restore', async () => {
    let reported: boolean | undefined;
    let uploading = true;
    const upload = body('Hello, and an upload');
    const { session } = sessionHarness(
      { record: record(), baseline: record().lexical },
      {
        failSave: () => true,
        duringSave: () => {
          if (uploading) {
            reported = session.patchLexical(upload, session.documentEpoch());
          }
        },
      },
    );
    const restore = () =>
      session.restoreRevision({
        lexical: buildLexicalParagraph('A restored revision'),
        title: 'Restored',
        custom_excerpt: null,
        feature_image: null,
        feature_image_alt: null,
        feature_image_caption: null,
      });

    expect(await restore()).toBe(false);
    expect(reported).toBe(false);
    expect(session.getLiveLexical()).toBe(JSON.stringify(upload));
    expect(session.hasUnsavedContent()).toBe(true);

    uploading = false;
    const typed = body('Hello, and an upload, and typing');
    session.patchLexical(typed, session.documentEpoch());
    expect(await restore()).toBe(false);
    expect(session.getLiveLexical()).toBe(JSON.stringify(typed));
  });

  it('stays put when a restore is not persisted, so the surface still showing the post keeps writing', async () => {
    const { session } = sessionHarness(
      { record: record(), baseline: record().lexical },
      { failSave: () => true },
    );
    const mounted = session.documentEpoch();

    expect(
      await session.restoreRevision({
        lexical: buildLexicalParagraph('A restored revision'),
        title: 'Restored',
        custom_excerpt: null,
        feature_image: null,
        feature_image_alt: null,
        feature_image_caption: null,
      }),
    ).toBe(false);

    expect(session.patchLexical(body('Hello, still typing'), mounted)).toBe(true);
    expect(session.getLiveLexical()).toBe(JSON.stringify(body('Hello, still typing')));
  });
});
