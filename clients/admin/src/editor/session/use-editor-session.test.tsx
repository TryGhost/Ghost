import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { buildPostEditorReadParams } from '@tryghost/admin-x-framework/api/post-contract';
import { postsDataType } from '@tryghost/admin-x-framework/api/posts';
import { apiUrl } from '@tryghost/admin-x-framework/helpers';
import { dispatchedIntents } from './__test-utils__/save-engine-spy';
import { record, updateCollision } from './__test-utils__/session-harness';
import { reportLeaveConfirmation, reportReload, reportSaveFailure } from '@/editor/report-error';
import { contentToText } from './content-text';
import type { SaveCompletion } from '@/editor/engine/save-engine';
import { searchIndexQueryKey } from '@/shared/search-index';
import { deferred } from '@/utils/deferred';
import type { EditorRecord } from './projection';
import { useEditorSession } from './use-editor-session';

type SaveEngineModule = typeof import('@/editor/engine/save-engine');
type EditorSessionModule = typeof import('./editor-session');

vi.mock('@/editor/engine/save-engine', async (importOriginal) => {
  const spy = await import('@/editor/session/__test-utils__/save-engine-spy');
  return spy.spiedSaveEngine(await importOriginal<SaveEngineModule>());
});

// The screen's read of the post and the update the session sends, driven by each spec.
const postApi = vi.hoisted(() => ({
  read: undefined as { posts: EditorRecord[] } | undefined,
  edit: vi.fn(),
}));

// Every read the screen offers the session, in order.
const offeredReads = vi.hoisted((): EditorRecord[] => []);

vi.mock('./editor-session', async (importOriginal) => {
  const actual = await importOriginal<EditorSessionModule>();
  const createEditorSession: EditorSessionModule['createEditorSession'] = (options) => {
    const session = actual.createEditorSession(options);
    return {
      ...session,
      recordRefetched: (read) => {
        offeredReads.push(read);
        return session.recordRefetched(read);
      },
    };
  };
  return { ...actual, createEditorSession };
});

beforeEach(() => {
  vi.mocked(reportReload).mockClear();
  dispatchedIntents.length = 0;
  postApi.read = undefined;
  postApi.edit.mockReset();
  offeredReads.length = 0;
});

vi.mock('@/editor/report-error', () => ({
  reportEditorError: vi.fn(),
  reportEditorNotice: vi.fn(),
  reportLeaveConfirmation: vi.fn(),
  reportReload: vi.fn(),
  reportSaveFailure: vi.fn(),
}));

// The real hooks hand back one stable function per mount; a fresh mock per
// render would make the handle churn for a reason the hook does not own.
const stable = vi.hoisted(() => ({ fetchApi: vi.fn(), generateSlug: vi.fn() }));

vi.mock('@tryghost/admin-x-framework/hooks', () => ({
  useFetchApi: () => stable.fetchApi,
}));

vi.mock('@tryghost/admin-x-framework/api/config', () => ({
  useBrowseConfig: () => ({ data: undefined }),
}));

vi.mock('@tryghost/admin-x-framework/api/slugs', () => ({
  useGenerateSlug: () => stable.generateSlug,
}));

vi.mock('@tryghost/admin-x-framework/api/posts', () => ({
  useAddPost: () => ({ mutateAsync: vi.fn() }),
  useEditPost: () => ({ mutateAsync: postApi.edit }),
  useEditorPost: () => ({ data: postApi.read }),
  postsDataType: 'PostsResponseType',
}));

vi.mock('@tryghost/admin-x-framework/api/pages', () => ({
  useAddPage: () => ({ mutateAsync: vi.fn() }),
  useEditPage: () => ({ mutateAsync: vi.fn() }),
  useEditorPage: () => ({ data: undefined }),
  pagesDataType: 'PagesResponseType',
}));

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

function Wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

function setup(loaded: EditorRecord = record(), postType: 'post' | 'page' = 'post') {
  return renderHook(
    () =>
      useEditorSession({
        postType,
        record: loaded,
        siteUrl: 'https://example.com',
      }),
    { wrapper: Wrapper },
  );
}

/** Characters a document with this title and body holds, as the reload report counts them. */
const charsOf = (title: string, lexical: string | null | undefined) =>
  contentToText(title, lexical ?? null).length;

/**
 * The handle is what every editor component memoizes on, so its identity has to
 * track the values it carries rather than the render that produced it.
 */
describe('useEditorSession handle identity', () => {
  it('keeps the same handle across a render that changed nothing', () => {
    const { result, rerender } = setup();
    const handle = result.current;

    rerender();

    expect(result.current).toBe(handle);
  });

  it('replaces the handle when a settings field changes', () => {
    const { result } = setup();
    const handle = result.current;

    act(() => result.current.stageSettings({ meta_title: 'A meta title' }));

    expect(result.current).not.toBe(handle);
    expect(result.current.settings.meta_title).toBe('A meta title');
  });

  it('keeps the same bind across a render and across an unrelated settings change', () => {
    const { result, rerender } = setup();
    const { bind } = result.current;

    rerender();
    expect(result.current.bind).toBe(bind);

    const handle = result.current;
    act(() => result.current.stageSettings({ meta_description: 'A meta description' }));

    expect(result.current).not.toBe(handle);
    expect(result.current.bind).toBe(bind);
  });

  it('keeps isDirty stable while the view does not change', () => {
    const { result, rerender } = setup();
    const { isDirty } = result.current;

    rerender();

    expect(result.current.isDirty).toBe(isDirty);
    expect(result.current.isDirty()).toBe(false);
  });

  it('reads the dirtiness the view holds now, not the one it was created with', () => {
    const { result } = setup();
    const { isDirty } = result.current;

    act(() => result.current.bind.onTitleChange('A new title'));

    expect(result.current.isDirty()).toBe(true);
    expect(result.current.isDirty).not.toBe(isDirty);
  });
});

describe('useEditorSession title blur', () => {
  it('commits a draft title as a field save', () => {
    const { result } = setup();

    act(() => result.current.bind.onTitleChange('A new title'));
    act(() => result.current.bind.onTitleBlur());

    expect(dispatchedIntents).toEqual(['field']);
  });

  it('stages a published title until an explicit save', () => {
    const { result } = setup(
      record({ status: 'published', published_at: '2025-12-01T00:00:00.000Z' }),
    );

    act(() => result.current.bind.onTitleChange('A new title'));
    act(() => result.current.bind.onTitleBlur());

    expect(result.current.pendingSave).toMatchObject({ blockedBy: null });
    expect(result.current.isDirty()).toBe(true);
  });

  it('keeps a draft title staged while an emptied author list is staged', async () => {
    const { result } = setup(record({ authors: [{ id: 'author-1' }] }));

    act(() => result.current.editSettings({ authors: [] }));
    act(() => result.current.bind.onTitleChange('A new title'));
    act(() => result.current.bind.onTitleBlur());

    await waitFor(() =>
      expect(result.current.pendingSave).toMatchObject({ blockedBy: { kind: 'validation' } }),
    );
  });
});

describe('useEditorSession reporting', () => {
  beforeEach(() => {
    vi.mocked(reportSaveFailure).mockClear();
    vi.mocked(reportLeaveConfirmation).mockClear();
  });

  it('reports a failed save for the post type the session edits', async () => {
    const { result } = setup();
    act(() => result.current.bind.onTitleChange('A new title'));

    await act(() => result.current.saveExplicit());

    expect(reportSaveFailure).toHaveBeenCalledTimes(1);
    const [failure, postType] = vi.mocked(reportSaveFailure).mock.calls[0];
    expect(failure).toMatchObject({ postId: 'abc123', persisted: true, status: 'draft' });
    expect(postType).toBe('post');
  });

  it('reports a leave the writer has to confirm', async () => {
    const { result } = setup();
    act(() => result.current.bind.onTitleChange('A new title'));
    await act(() => result.current.saveExplicit());

    await act(async () => {
      await expect(result.current.leaveRequested()).resolves.toBe('confirm');
    });

    expect(reportLeaveConfirmation).toHaveBeenCalledTimes(1);
    const [leave, postType] = vi.mocked(reportLeaveConfirmation).mock.calls[0];
    expect(leave).toMatchObject({ postId: 'abc123' });
    expect(leave.reasons).toContain('POST_HAS_ERROR');
    expect(postType).toBe('post');
  });
});

describe('useEditorSession refetched record', () => {
  it('offers an accepted read only once, however the engine moves on', async () => {
    const loaded = record();
    postApi.read = { posts: [loaded] };
    postApi.edit.mockResolvedValue({
      posts: [record({ title: 'A new title', updated_at: '2026-01-01T00:00:01.000Z' })],
    });
    const { result } = setup(loaded);
    expect(offeredReads).toEqual([loaded]);

    act(() => result.current.bind.onTitleChange('A new title'));
    await act(() => result.current.saveExplicit());

    expect(postApi.edit).toHaveBeenCalledTimes(1);
    expect(offeredReads).toEqual([loaded]);
  });

  it('keeps describing its own version when a read brings another writer’s', () => {
    const { result, rerender } = setup();
    const loaded = result.current.loadedRecord;

    postApi.read = {
      posts: [record({ title: 'Their title', updated_at: '2026-01-02T00:00:00.000Z' })],
    };
    rerender();

    expect(result.current.loadedRecord).toBe(loaded);
    expect(result.current.isDirty()).toBe(false);
    expect(result.current.newerVersionAvailable).toBe(true);
  });

  it('describes a read of its own save once that save has landed', async () => {
    const answer = deferred<{ posts: EditorRecord[] }>();
    postApi.edit.mockReturnValueOnce(answer.promise);
    const { result, rerender } = setup();
    const loaded = result.current.loadedRecord;

    act(() => result.current.bind.onTitleChange('A new title'));
    let saving!: Promise<SaveCompletion>;
    act(() => {
      saving = result.current.saveExplicit();
    });
    await waitFor(() => expect(postApi.edit).toHaveBeenCalledTimes(1));

    // The read reached the server after the write, and this tab before its answer.
    const ownSave = record({ title: 'A new title', updated_at: '2026-01-01T00:00:01.000Z' });
    postApi.read = { posts: [ownSave] };
    rerender();
    expect(result.current.loadedRecord).toBe(loaded);
    expect(result.current.newerVersionAvailable).toBe(false);

    await act(async () => {
      answer.resolve({ posts: [ownSave] });
      await saving;
    });

    expect(result.current.loadedRecord).toBe(ownSave);
    expect(result.current.isDirty()).toBe(false);
    expect(result.current.newerVersionAvailable).toBe(false);
  });
});

describe('useEditorSession saved record', () => {
  const screenRead = [postsDataType, apiUrl('/posts/abc123/', buildPostEditorReadParams())];

  beforeEach(() => queryClient.clear());

  it('writes the record a save was answered with into the screen’s read', async () => {
    const answered = record({ title: 'A new title', updated_at: '2026-01-01T00:00:01.000Z' });
    postApi.edit.mockResolvedValue({ posts: [answered] });
    const { result } = setup();

    act(() => result.current.bind.onTitleChange('A new title'));
    await act(() => result.current.saveExplicit());

    expect(queryClient.getQueryData(screenRead)).toEqual({ posts: [answered] });
  });

  it('keeps a later version a read put there before the save’s answer landed', async () => {
    const answer = deferred<{ posts: EditorRecord[] }>();
    postApi.edit.mockReturnValueOnce(answer.promise);
    const { result } = setup();

    act(() => result.current.bind.onTitleChange('A new title'));
    let saving!: Promise<SaveCompletion>;
    act(() => {
      saving = result.current.saveExplicit();
    });
    await waitFor(() => expect(postApi.edit).toHaveBeenCalledTimes(1));

    // Another writer saved after this one, and a read of theirs landed first.
    const theirs = {
      posts: [record({ title: 'Their title', updated_at: '2026-01-01T00:00:02.000Z' })],
    };
    queryClient.setQueryData(screenRead, theirs);
    await act(async () => {
      answer.resolve({
        posts: [record({ title: 'A new title', updated_at: '2026-01-01T00:00:01.000Z' })],
      });
      await saving;
    });

    expect(queryClient.getQueryData(screenRead)).toBe(theirs);
  });
});

describe('useEditorSession reload', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('puts the loaded copy back over unsaved work, with no request', () => {
    const { result } = setup();
    const loadedTitle = result.current.bind.title;
    act(() => result.current.bind.onTitleChange('Typed and not wanted'));
    expect(result.current.isDirty()).toBe(true);
    const requests = stable.fetchApi.mock.calls.length;

    let reverted = false;
    act(() => {
      reverted = result.current.revert();
    });

    expect(reverted).toBe(true);
    expect(result.current.bind.title).toBe(loadedTitle);
    expect(result.current.isDirty()).toBe(false);
    expect(stable.fetchApi.mock.calls.length).toBe(requests);
  });

  it('refuses a newer version when the writer edits while the reload waits', async () => {
    const newer = record({ title: 'Their title', updated_at: '2026-01-02T00:00:00.000Z' });
    stable.fetchApi.mockResolvedValueOnce({ posts: [newer] });
    const cancelled = deferred<void>();
    const cancelQueries = vi
      .spyOn(queryClient, 'cancelQueries')
      .mockReturnValueOnce(cancelled.promise);
    const { result } = setup();
    const loaded = result.current.loadedRecord;

    let reloading!: Promise<string>;
    act(() => {
      reloading = result.current.reload({ source: 'newer_version' });
    });
    await waitFor(() => expect(cancelQueries).toHaveBeenCalledTimes(1));
    act(() => result.current.bind.onTitleChange('Typed while reloading'));

    let outcome = '';
    await act(async () => {
      cancelled.resolve();
      outcome = await reloading;
    });

    expect(outcome).toBe('superseded');
    expect(result.current.loadedRecord).toBe(loaded);
    expect(result.current.bind.title).toBe('Typed while reloading');
  });

  it('keeps what the writer typed while the read was out, after that typing collided', async () => {
    const newer = record({ title: 'Their title', updated_at: '2026-01-02T00:00:00.000Z' });
    const read = deferred<{ posts: EditorRecord[] }>();
    stable.fetchApi.mockReturnValueOnce(read.promise);
    postApi.edit.mockRejectedValueOnce(updateCollision());
    const { result } = setup();

    let reloading!: Promise<string>;
    act(() => {
      reloading = result.current.reload({ source: 'newer_version' });
    });
    act(() => result.current.bind.onTitleChange('Typed while reloading'));
    await act(async () => {
      await result.current.saveExplicit();
    });
    expect(result.current.state.kind).toBe('conflict');

    let outcome = '';
    await act(async () => {
      read.resolve({ posts: [newer] });
      outcome = await reloading;
    });

    expect(outcome).toBe('superseded');
    expect(result.current.bind.title).toBe('Typed while reloading');
    expect(result.current.contentKey).toBe(0);
    expect(result.current.state.kind).toBe('conflict');
    expect(reportReload).toHaveBeenCalledExactlyOnceWith({
      source: 'newer_version',
      outcome: 'superseded',
      postType: 'post',
      postStatus: record().status,
      unsaved: true,
      unsavedMs: expect.any(Number) as number,
      newer: true,
      saveInFlight: false,
      charsBefore: charsOf('Typed while reloading', record().lexical),
      charsAfter: charsOf('Their title', newer.lexical),
      readMs: expect.any(Number) as number,
    });
  });

  it('keeps work held behind a collision from a reload nobody confirmed', async () => {
    const newer = record({ title: 'Their title', updated_at: '2026-01-02T00:00:00.000Z' });
    stable.fetchApi.mockResolvedValueOnce({ posts: [newer] });
    postApi.edit.mockRejectedValueOnce(updateCollision());
    const { result } = setup();
    act(() => result.current.bind.onTitleChange('Typed before the read'));
    await act(async () => {
      await result.current.saveExplicit();
    });
    expect(result.current.state.kind).toBe('conflict');

    let outcome = '';
    await act(async () => {
      outcome = await result.current.reload({ source: 'newer_version' });
    });

    expect(outcome).toBe('failed');
    expect(result.current.bind.title).toBe('Typed before the read');
    expect(result.current.state.kind).toBe('conflict');
    expect(reportReload).toHaveBeenCalledExactlyOnceWith({
      source: 'newer_version',
      outcome: 'refused',
      postType: 'post',
      postStatus: record().status,
      unsaved: true,
      unsavedMs: expect.any(Number) as number,
      newer: true,
      saveInFlight: false,
      charsBefore: charsOf('Typed before the read', record().lexical),
      charsAfter: charsOf('Their title', newer.lexical),
      readMs: expect.any(Number) as number,
    });
  });

  it('reports a later version it could not take while a save was out', async () => {
    const newer = record({ title: 'Their title', updated_at: '2026-01-02T00:00:00.000Z' });
    stable.fetchApi.mockResolvedValueOnce({ posts: [newer] });
    const saving = deferred<never>();
    postApi.edit.mockReturnValueOnce(saving.promise);
    const { result } = setup();
    act(() => result.current.bind.onTitleChange('Being saved'));
    act(() => {
      void result.current.saveExplicit();
    });
    await waitFor(() => expect(postApi.edit).toHaveBeenCalledTimes(1));

    let outcome = '';
    await act(async () => {
      outcome = await result.current.reload({ source: 'race_fallback', discardUnsaved: true });
    });

    expect(outcome).toBe('failed');
    expect(reportReload).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        outcome: 'refused',
        unsaved: true,
        newer: true,
        saveInFlight: true,
      }),
    );
  });

  it('reports the unsaved work a confirmed discard replaced', async () => {
    const newer = record({ title: 'Their title', updated_at: '2026-01-02T00:00:00.000Z' });
    stable.fetchApi.mockResolvedValueOnce({ posts: [newer] });
    const { result } = setup();
    act(() => result.current.bind.onTitleChange('Confirmed away'));

    let outcome = '';
    await act(async () => {
      outcome = await result.current.reload({ source: 'conflict_banner', discardUnsaved: true });
    });

    expect(outcome).toBe('reloaded');
    expect(vi.mocked(reportReload).mock.calls[0][0].readMs).toBeGreaterThanOrEqual(0);
    expect(reportReload).toHaveBeenCalledExactlyOnceWith({
      source: 'conflict_banner',
      outcome: 'reloaded',
      postType: 'post',
      postStatus: record().status,
      unsaved: true,
      unsavedMs: expect.any(Number) as number,
      newer: true,
      saveInFlight: false,
      charsBefore: charsOf('Confirmed away', record().lexical),
      charsAfter: charsOf('Their title', newer.lexical),
      readMs: expect.any(Number) as number,
    });
  });

  it('finds no later version in a refused copy at the version the document holds', async () => {
    // A later copy an earlier spec cached would stand in for this read.
    queryClient.clear();
    stable.fetchApi.mockResolvedValueOnce({ posts: [record({ title: 'Same version' })] });
    const { result } = setup();
    act(() => result.current.bind.onTitleChange('Unsaved'));

    let outcome = '';
    await act(async () => {
      outcome = await result.current.reload({ source: 'newer_version' });
    });

    expect(outcome).toBe('failed');
    // Not news: the reporter sends nothing for it.
    expect(reportReload).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ outcome: 'refused', unsaved: true, newer: false }),
    );
  });

  it('times the read and counts an untitled copy by its words alone', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const newer = record({ title: '(Untitled)', updated_at: '2026-01-02T00:00:00.000Z' });
      const read = deferred<{ posts: EditorRecord[] }>();
      stable.fetchApi.mockReturnValueOnce(read.promise);
      const { result } = setup();
      act(() => result.current.bind.onTitleChange('Confirmed away'));

      let reloading!: Promise<string>;
      act(() => {
        reloading = result.current.reload({ source: 'conflict_banner', discardUnsaved: true });
      });
      vi.advanceTimersByTime(1_234);
      await act(async () => {
        read.resolve({ posts: [newer] });
        await reloading;
      });

      expect(reportReload).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          // Typed when the read began, so unsaved for as long as the read took.
          unsavedMs: 1_234,
          readMs: 1_234,
          charsAfter: charsOf('', newer.lexical),
        }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('replaces nothing and reports nothing once the writer left while the cache settled', async () => {
    const newer = record({ title: 'Their title', updated_at: '2026-01-02T00:00:00.000Z' });
    stable.fetchApi.mockResolvedValueOnce({ posts: [newer] });
    const cancelled = deferred<void>();
    const cancelQueries = vi
      .spyOn(queryClient, 'cancelQueries')
      .mockReturnValueOnce(cancelled.promise);
    const { result } = setup();
    act(() => result.current.bind.onTitleChange('Unsaved'));

    let reloading!: Promise<string>;
    act(() => {
      reloading = result.current.reload({ source: 'conflict_banner', discardUnsaved: true });
    });
    await waitFor(() => expect(cancelQueries).toHaveBeenCalled());
    act(() => result.current.dispose());

    let outcome = '';
    await act(async () => {
      cancelled.resolve();
      outcome = await reloading;
    });

    expect(outcome).toBe('abandoned');
    expect(reportReload).not.toHaveBeenCalled();
  });

  it('reports a page as a page', async () => {
    const newer = record({ title: 'Their title', updated_at: '2026-01-02T00:00:00.000Z' });
    stable.fetchApi.mockResolvedValueOnce({ pages: [newer] });
    const { result } = setup(record(), 'page');
    act(() => result.current.bind.onTitleChange('Confirmed away'));

    await act(async () => {
      await result.current.reload({ source: 'conflict_banner', discardUnsaved: true });
    });

    expect(reportReload).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ postType: 'page', outcome: 'reloaded' }),
    );
  });

  it('keeps an edit made after a confirmed discard began reading', async () => {
    const newer = record({ title: 'Their title', updated_at: '2026-01-02T00:00:00.000Z' });
    const read = deferred<{ posts: EditorRecord[] }>();
    stable.fetchApi.mockReturnValueOnce(read.promise);
    const { result } = setup();
    act(() => result.current.bind.onTitleChange('Confirmed away'));

    let reloading!: Promise<string>;
    act(() => {
      reloading = result.current.reload({ source: 'conflict_banner', discardUnsaved: true });
    });
    act(() => result.current.bind.onTitleChange('Typed after confirming'));

    let outcome = '';
    await act(async () => {
      read.resolve({ posts: [newer] });
      outcome = await reloading;
    });

    expect(outcome).toBe('superseded');
    expect(result.current.bind.title).toBe('Typed after confirming');
  });

  it('replaces nothing once the caller no longer wants the copy', async () => {
    const newer = record({ title: 'Their title', updated_at: '2026-01-02T00:00:00.000Z' });
    const read = deferred<{ posts: EditorRecord[] }>();
    stable.fetchApi.mockReturnValueOnce(read.promise);
    const { result } = setup();
    let wanted = true;

    let reloading!: Promise<string>;
    act(() => {
      reloading = result.current.reload({ source: 'catch_up', onlyIf: () => wanted });
    });
    wanted = false;

    let outcome = '';
    await act(async () => {
      read.resolve({ posts: [newer] });
      outcome = await reloading;
    });

    expect(outcome).toBe('withdrawn');
    expect(result.current.contentKey).toBe(0);
    expect(result.current.loadedRecord?.updated_at).not.toBe(newer.updated_at);
    // The writer decides when to read it in.
    expect(result.current.newerVersionAvailable).toBe(true);
    expect(reportReload).toHaveBeenCalledExactlyOnceWith({
      source: 'catch_up',
      outcome: 'withdrawn',
      postType: 'post',
      postStatus: record().status,
      unsaved: false,
      unsavedMs: null,
      newer: true,
      saveInFlight: false,
      charsBefore: charsOf(record().title, record().lexical),
      charsAfter: charsOf('Their title', newer.lexical),
      readMs: expect.any(Number) as number,
    });
  });

  it('leaves the screen’s read alone when the writer left before the reload’s read came back', async () => {
    const newer = record({ title: 'Their title', updated_at: '2026-01-02T00:00:00.000Z' });
    const read = deferred<{ posts: EditorRecord[] }>();
    stable.fetchApi.mockReturnValueOnce(read.promise);
    const cancelQueries = vi.spyOn(queryClient, 'cancelQueries');
    const setQueryData = vi.spyOn(queryClient, 'setQueryData');
    const { result, unmount } = setup();

    let reloading!: Promise<string>;
    act(() => {
      reloading = result.current.reload({ source: 'newer_version' });
    });
    unmount();
    // Disposal follows the unmount by a tick.
    await new Promise((resolve) => {
      setTimeout(resolve);
    });
    read.resolve({ posts: [newer] });

    expect(await reloading).toBe('abandoned');
    expect(cancelQueries).not.toHaveBeenCalled();
    expect(setQueryData).not.toHaveBeenCalled();
  });

  type Read = ReturnType<typeof deferred<{ posts: EditorRecord[] }>>;
  it.each([
    ['fails', (read: Read) => read.reject(new Error('offline'))],
    ['finds no post', (read: Read) => read.resolve({ posts: [] })],
  ])('reports nothing when the reload’s read %s after the writer left', async (_, settle) => {
    const read = deferred<{ posts: EditorRecord[] }>();
    stable.fetchApi.mockReturnValueOnce(read.promise);
    const { result, unmount } = setup();

    let reloading!: Promise<string>;
    act(() => {
      reloading = result.current.reload({ source: 'newer_version' });
    });
    unmount();
    // Disposal follows the unmount by a tick.
    await new Promise((resolve) => {
      setTimeout(resolve);
    });
    settle(read);

    expect(await reloading).toBe('abandoned');
  });
});

describe('useEditorSession search index', () => {
  const postsList = searchIndexQueryKey('posts');

  beforeEach(() => queryClient.clear());

  it('writes a save that lands after the writer left into the posts list', async () => {
    const loaded = record();
    queryClient.setQueryData(postsList, {
      posts: [{ id: loaded.id, title: loaded.title, slug: loaded.slug }],
    });
    const answer = deferred<{ posts: EditorRecord[] }>();
    postApi.edit.mockReturnValueOnce(answer.promise);
    const { result, unmount } = setup(loaded);

    act(() => result.current.bind.onTitleChange('Saved after leaving'));
    let saving!: Promise<SaveCompletion>;
    act(() => {
      saving = result.current.saveExplicit();
    });
    await waitFor(() => expect(postApi.edit).toHaveBeenCalledTimes(1));
    unmount();
    // Disposal follows the unmount by a tick, so the answer reaches a disposed session.
    await new Promise((resolve) => {
      setTimeout(resolve);
    });
    answer.resolve({
      posts: [record({ title: 'Saved after leaving', updated_at: '2026-01-01T00:00:01.000Z' })],
    });
    await saving;

    expect(queryClient.getQueryData(postsList)).toMatchObject({
      posts: [{ id: loaded.id, title: 'Saved after leaving' }],
    });
  });
});

describe('useEditorSession sign-in asked for outside a save', () => {
  it('opens the sign-in dialog and answers every request once the writer signs in', async () => {
    const { result } = setup();
    expect(result.current.reauthOpen).toBe(false);

    let first: Promise<boolean> = Promise.resolve(false);
    let second: Promise<boolean> = Promise.resolve(false);
    act(() => {
      first = result.current.requestReauth();
      second = result.current.requestReauth();
    });
    expect(result.current.reauthOpen).toBe(true);

    act(() => result.current.reauthSucceeded());

    await expect(first).resolves.toBe(true);
    await expect(second).resolves.toBe(true);
    expect(result.current.reauthOpen).toBe(false);
    expect(result.current.state.kind).toBe('idle');
  });

  it('answers false when the writer abandons it, leaving the engine alone', async () => {
    const { result } = setup();

    let request: Promise<boolean> = Promise.resolve(true);
    act(() => {
      request = result.current.requestReauth();
    });
    act(() => result.current.reauthAbandoned());

    await expect(request).resolves.toBe(false);
    expect(result.current.reauthOpen).toBe(false);
    expect(result.current.state.kind).toBe('idle');
  });

  it('answers false when the editor goes while it waits', async () => {
    const { result, unmount } = setup();

    let request: Promise<boolean> = Promise.resolve(true);
    act(() => {
      request = result.current.requestReauth();
    });
    unmount();

    await expect(request).resolves.toBe(false);
  });
});
