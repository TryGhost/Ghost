import { describe, expect, it } from 'vitest';
import {
  body,
  LOADED_AT,
  record,
  sessionHarness,
} from '@/editor/session/__test-utils__/session-harness';

// A draft that several people edit together has a body the server saves; see
// collaboration/use-collaboration.ts. The session of each of them still saves
// the title and settings.
describe('a session whose body is shared', () => {
  const sharing = (isShared = () => true) =>
    sessionHarness({ record: record(), sharedBody: isShared });

  it('never counts the body as unsaved, whatever is typed', () => {
    const { session } = sharing();

    session.patchLexical(body('Hello, typed by anyone in the room'));

    expect(session.getSaveSnapshot().isDirty).toBe(false);
    // the screen still reads the live body, for the word count and the publish flow
    expect(session.getLiveLexical()).toBe(
      JSON.stringify(body('Hello, typed by anyone in the room')),
    );
  });

  it('saves a title without sending the body', async () => {
    const { session, state } = sharing();
    session.patchLexical(body('Typed in the room'));

    session.patchTitle('A new title');
    session.commitTitle('A new title');
    await session.dispatchExplicit();

    expect(state.updates).toHaveLength(1);
    expect(state.updates[0].payload).toMatchObject({ id: 'abc123', title: 'A new title' });
    expect(state.updates[0].payload).not.toHaveProperty('lexical');
    expect(session.getSaveSnapshot().isDirty).toBe(false);
  });

  it('makes its next save from the version a room reports', async () => {
    const { session, state } = sharing();

    session.adoptVersion('2026-01-01T00:00:30.000Z');
    session.patchTitle('A new title');
    session.commitTitle('A new title');
    await session.dispatchExplicit();

    expect(state.updates[0].payload.updated_at).toBe('2026-01-01T00:00:30.000Z');
  });

  it('keeps the version it holds when a room reports an older one', async () => {
    const { session, state } = sharing();

    session.adoptVersion('2025-12-31T23:59:59.000Z');
    session.patchTitle('A new title');
    session.commitTitle('A new title');
    await session.dispatchExplicit();

    expect(state.updates[0].payload.updated_at).toBe(LOADED_AT);
  });

  it('goes back to saving the body once the post is no longer shared', async () => {
    let isShared = true;
    const { session, state } = sharing(() => isShared);
    session.patchLexical(body('Typed in the room'));
    expect(session.getSaveSnapshot().isDirty).toBe(false);

    isShared = false;
    session.setBaseline(record().lexical);
    session.patchLexical(body('Typed alone'));
    expect(session.getSaveSnapshot().isDirty).toBe(true);
    await session.dispatchExplicit();

    expect(state.updates[0].payload).toMatchObject({
      lexical: JSON.stringify(body('Typed alone')),
    });
  });
});
