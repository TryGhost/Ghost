import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { APIError } from '@tryghost/admin-x-framework/errors';
import { apiUrl } from '@tryghost/admin-x-framework/helpers';
import { useFetchApi } from '@tryghost/admin-x-framework/hooks';
import { useBrowseConfig } from '@tryghost/admin-x-framework/api/config';
import { useGenerateSlug } from '@tryghost/admin-x-framework/api/slugs';
import {
  useAddPage,
  useEditPage,
  useEditorPage,
  pagesDataType,
  type PageStatus,
} from '@tryghost/admin-x-framework/api/pages';
import {
  useAddPost,
  useEditPost,
  useEditorPost,
  postsDataType,
  type PostStatus,
} from '@tryghost/admin-x-framework/api/posts';
import {
  buildPostEditorReadParams,
  type PostWriteOptions,
} from '@tryghost/admin-x-framework/api/post-contract';
import {
  DEFAULT_TITLE,
  isCollisionToken,
  type LeaveDecision,
  type SaveCompletion,
  type SaveEngineState,
} from '@/editor/engine/save-engine';
import type { RestoredRevision } from '@/editor/engine/change-tracker';
import type { LexicalInput } from '@/editor/engine/lexical-compare';
import type { PostType } from '@/editor/card-config';
import { createLocalRevisionWriter } from '@/editor/local-revisions';
import {
  reportEditorError,
  reportLeaveConfirmation,
  reportReload,
  reportSaveFailure,
  type ReloadReport,
  type ReloadSource,
} from '@/editor/report-error';
import { contentToText } from './content-text';
import {
  createEditorSession,
  type EditorCreatePayload,
  type EditorEditPayload,
  type EditorSession,
  type EditorSessionView,
} from './editor-session';
import { createPublishDispatcher } from './publish-dispatch';
import type { PublishDispatcher } from '@/editor/publish/publish-options';
import type { EditorRecord } from './projection';
import type { EditorSettingsFields, EditorSettingsPatch } from './settings-fields';
import { EDITOR_REQUEST_OPTIONS } from '@/editor/request-options';
import { syncSearchIndexes } from '@/shared/search-index';

/**
 * What a reload found: the server's copy, a post that is no longer there, or a
 * read that failed. `abandoned` means the writer left the editor before the read
 * came back, so there was nothing left to replace. `superseded` means the writer
 * edited the document while the read was out, so it was kept; `withdrawn` means
 * the caller's `onlyIf` no longer wanted the copy when it came.
 */
export type ReloadOutcome =
  | 'reloaded'
  | 'gone'
  | 'failed'
  | 'abandoned'
  | 'superseded'
  | 'withdrawn';

export interface DocumentReloadOptions {
  /** What asked for the reload, as reported when it meets unsaved work. */
  source: ReloadSource;
  /**
   * The server's copy may replace what was unsaved when the reload began: the writer confirmed it,
   * or (the race fallback) the lease decided it. Edits made after the reload began are kept.
   */
  discardUnsaved?: boolean;
  /** Asked as the read lands, before anything is replaced: false withdraws a reload whose reason has passed. */
  onlyIf?: () => boolean;
}

interface EditorReadResponse {
  posts?: EditorRecord[];
  pages?: EditorRecord[];
}

export interface EditorSessionBinding {
  title: string;
  excerpt: string;
  initialLexical: string | null;
  onTitleChange: (title: string) => void;
  onTitleBlur: () => void;
  onExcerptChange: (excerpt: string) => void;
  onLexicalChange: (lexical: unknown) => void;
  onSecondaryChange: (lexical: unknown) => void;
  onSecondaryError: () => void;
}

export interface EditorSessionHandle {
  bind: EditorSessionBinding;
  state: SaveEngineState;
  pendingSave: EditorSessionView['pendingSave'];
  /** The server ID the post holds, once a create has acknowledged one. */
  persistedId: string | null;
  /** The server ID acquired by this session's first create, if it began new. */
  createdId: string | null;
  /** Moves when a reload replaces the document; keys the editor surface so both Koenig instances re-seed. */
  contentKey: number;
  /** The record the session is loaded at, replaced by a reload. */
  loadedRecord?: EditorRecord;
  isDirty: () => boolean;
  /** How long the document has been unsaved, since it last was not; null while nothing is. */
  unsavedFor: () => number | null;
  /** Whether a reload would discard the writer's own work, as opposed to only a failed save. */
  hasUnsavedContent: () => boolean;
  /** The unsaved title and body as plain text, for the writer to keep. */
  contentText: () => string;
  /**
   * Replaces the document with the server's copy, or says why it could not. Unsaved work is kept
   * unless the writer chose to discard it, and an edit made while the read was out always is.
   */
  reload: (options: DocumentReloadOptions) => Promise<ReloadOutcome>;
  /** Asks the server whether a later version than this document's was saved. Null when the read fails. */
  hasNewerVersion: () => Promise<boolean | null>;
  /** Puts back the copy the document was last loaded at, dropping unsaved work, with no request. False when it could not. */
  revert: () => boolean;
  /** A later version was saved elsewhere, and a reload onto it would lose nothing. */
  newerVersionAvailable: boolean;
  /** Puts a revision's content back into the editor and saves it; true once persisted. */
  restoreRevision: (restored: RestoredRevision) => Promise<boolean>;
  patchFeatureImage: EditorSession['patchFeatureImage'];
  /** The session's current epoch; surfaces pin it as `contentKey` moves. */
  documentEpoch: EditorSession['documentEpoch'];
  /** The feature image's alt text and caption the session holds, another writer's once adopted. */
  featureImageAlt: string | null;
  featureImageCaption: string | null;
  /** The live settings fields, re-read on every sidebar edit. */
  settings: EditorSettingsFields;
  /** Stages a settings field, then asks the engine to save it. */
  editSettings: (patch: EditorSettingsPatch) => void;
  /** Stages a settings field the writer is still typing into, committing nothing. */
  stageSettings: (patch: EditorSettingsPatch) => void;
  /** Requests a settings save on the gesture that ends a settings-panel edit. */
  commitSettings: () => void;
  /** Requests a field save on the gesture that ends a canvas edit: the excerpt under the title or the feature image. */
  commitField: () => void;
  /** A field save whose completion the caller acts on, such as a lost lease's flush. */
  saveField: () => Promise<SaveCompletion>;
  /** The title the engine holds, which is the default title while the input is blank. */
  title: string;
  /** The slug the machine holds, which the URL section's input reads. */
  slug: string;
  /** Routes a manual slug edit through the slug machine, then the save policy. */
  editSlug: EditorSession['editSlug'];
  /** The status and publish time the sidebar's date field reads. */
  publishTime: EditorSessionView['publishTime'];
  /** Stages the publish time, then applies the sidebar's save policy. */
  editPublishedAt: (publishedAt: string) => void;
  /** The post as the engine reads it: identity, status, publish time and title. */
  getSaveSnapshot: EditorSession['getSaveSnapshot'];
  /** The body the writer is looking at, which a save has not necessarily seen yet. */
  getLiveLexical: EditorSession['getLiveLexical'];
  /** Retries the failed save the status line reports. */
  retrySave: () => void;
  /** The field an explicit save would be refused over, read from the save's own validator. */
  invalidField: EditorSession['invalidField'];
  /** An explicit save whose completion the caller acts on, such as before a publish or preview. */
  saveExplicit: () => Promise<SaveCompletion>;
  /** Runs the publish flow's commands through the engine, the only writer. */
  dispatchPublish: PublishDispatcher;
  /**
   * Whether the sign-in dialog is open: a save found the session gone, or a read or
   * request outside the engine asked for sign-in with `requestReauth()`.
   */
  reauthOpen: boolean;
  /**
   * Opens the sign-in dialog for a read or request outside the engine's saves that
   * found the session gone. Resolves true once the writer has signed in again, so the
   * caller can repeat it, and false when they abandon the dialog. Requests made while
   * the dialog is open share it.
   */
  requestReauth: () => Promise<boolean>;
  /** Takes a later version of the post that a shared body's room reported. */
  adoptVersion: (updatedAt: string, change: 'body' | 'other') => void;
  reauthSucceeded: () => void;
  reauthAbandoned: () => void;
  /** Resolves once nothing is in flight; `proceed` means leaving loses nothing. */
  leaveRequested: () => Promise<LeaveDecision>;
  /** Ends the session: aborts what is in flight and refuses every later write. */
  dispose: () => void;
}

export interface UseEditorSessionOptions {
  postType: PostType;
  record?: EditorRecord;
  siteUrl: string;
  /** Authors a post this session creates. */
  currentUserId?: string;
  /** Tags for each failed save this session reports, read when it fails. */
  saveFailureTags?: () => Record<string, string | boolean>;
  /**
   * The body is a document shared with other editors, which the server saves; see
   * use-collaboration.ts. The session then never sends or autosaves the body.
   */
  sharedBody?: boolean;
  /**
   * Has the server save a shared body now, and answers with the post's version
   * afterwards. Every save the session sends waits for it, so that whatever the
   * save is for (a setting, publishing) finds the stored body current and is made
   * from the version that save produced.
   */
  saveSharedBody?: () => Promise<string | null>;
}

/** A page is never sent, so the page write contract has no such status. */
function pageStatus(status: PostStatus | undefined): PageStatus | undefined {
  return status === 'sent' ? undefined : status;
}

/** Anything but a finite positive millisecond count leaves the engine's own debounce standing. */
function bootedDebounceMs(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

/** The screen's read of the post: its URL, and the cache entry the loader and the session share. */
export function editorRead(postType: PostType, id: string) {
  const path = postType === 'page' ? `/pages/${id}/` : `/posts/${id}/`;
  const url = apiUrl(path, buildPostEditorReadParams());
  return { url, queryKey: [postType === 'page' ? pagesDataType : postsDataType, url] as const };
}

/** The post a read of the screen's query holds. */
function recordIn(
  postType: PostType,
  data: EditorReadResponse | undefined,
): EditorRecord | undefined {
  return postType === 'page' ? data?.pages?.[0] : data?.posts?.[0];
}

/** The engine states in which a save of this tab's is out or about to be. */
const SAVING: ReadonlySet<SaveEngineState['kind']> = new Set([
  'preparing',
  'saving',
  'pending-coalesced',
]);

/** Whether `token` names a later version than `held`. */
function isLaterToken(token: string | null | undefined, held: string | null): boolean {
  return isCollisionToken(token) && isCollisionToken(held) && Date.parse(token) > Date.parse(held);
}

/** Whether one `updated_at` names a later version than another; any is later than none. */
function isLaterVersionToken(version: string, than: string | null | undefined): boolean {
  return !than || Date.parse(version) > Date.parse(than);
}

/** Whether `cached` is a later version of the same post as `record`. */
function isLaterVersion(
  cached: EditorRecord | undefined,
  record: EditorRecord,
): cached is EditorRecord {
  return (
    !!cached &&
    cached.id === record.id &&
    isCollisionToken(cached.updated_at) &&
    isCollisionToken(record.updated_at) &&
    Date.parse(cached.updated_at) > Date.parse(record.updated_at)
  );
}

export function useEditorSession({
  postType,
  record,
  siteUrl,
  currentUserId,
  saveFailureTags,
  sharedBody = false,
  saveSharedBody,
}: UseEditorSessionOptions): EditorSessionHandle {
  const fetchApi = useFetchApi();
  const queryClient = useQueryClient();
  const { data: configData } = useBrowseConfig({ requestOptions: EDITOR_REQUEST_OPTIONS });
  const generateSlug = useGenerateSlug();
  const { mutateAsync: addPost } = useAddPost();
  const { mutateAsync: editPost } = useEditPost();
  const { mutateAsync: addPage } = useAddPage();
  const { mutateAsync: editPage } = useEditPage();

  const [persistedId, setPersistedId] = useState<string | null>(record?.id ?? null);
  const [title, setTitle] = useState(() =>
    record?.title === DEFAULT_TITLE ? '' : (record?.title ?? ''),
  );
  const [initialLexical, setInitialLexical] = useState(() => record?.lexical ?? null);
  const [loadedRecord, setLoadedRecord] = useState(record);
  const [contentKey, setContentKey] = useState(0);

  const shared = useRef({ sharedBody, saveSharedBody });
  useEffect(() => {
    shared.current = { sharedBody, saveSharedBody };
  });

  const transport = useRef({
    addPost,
    editPost,
    addPage,
    editPage,
    generateSlug,
    fetchApi,
    postType,
  });
  useEffect(() => {
    transport.current = { addPost, editPost, addPage, editPage, generateSlug, fetchApi, postType };
  });

  // `editorAutosaveDebounceMs` is test-only: the acceptance harness injects it through
  // its config boot override, and Ghost's `/config/` allow-list never sends it.
  const autosaveDebounceMs = useRef<number | undefined>(undefined);
  useEffect(() => {
    autosaveDebounceMs.current = bootedDebounceMs(configData?.config.editorAutosaveDebounceMs);
  });

  // Post and page edits leave the search-index lists alone, so the record each
  // write is answered with is written into them on its way to the session.
  const listed = <Saved extends EditorRecord | undefined>(
    key: 'posts' | 'pages',
    saved: Saved,
  ): Saved => {
    if (saved) {
      syncSearchIndexes(queryClient, key, saved);
    }
    return saved;
  };

  // Construction must start no timer, request or outside subscription:
  // StrictMode may call this twice and discard the first session undisposed.
  const [session] = useState<EditorSession>(() =>
    createEditorSession({
      record,
      siteUrl,
      currentUserId,
      saveFailureMessage: `Couldn’t save this ${postType}.`,
      autosaveDebounceMs: () => autosaveDebounceMs.current,
      sharedBody: () => shared.current.sharedBody,
      onIdAcquired: setPersistedId,
      // The loader opens the post again from this entry when the read that reopens
      // it fails; a later version a read put there stays.
      onSaveAcknowledged: (saved) => {
        queryClient.setQueryData<EditorReadResponse>(
          editorRead(postType, saved.id).queryKey,
          (cached) => {
            if (isLaterVersion(recordIn(postType, cached), saved)) {
              return undefined;
            }
            return postType === 'page' ? { pages: [saved] } : { posts: [saved] };
          },
        );
      },
      onError: reportEditorError,
      onSaveFailed: (failure) => reportSaveFailure(failure, postType, saveFailureTags?.()),
      onLeaveConfirmed: (leave) => reportLeaveConfirmation(leave, postType),
      localRevisions: createLocalRevisionWriter({
        type: postType,
        storage: () => window.localStorage,
        onError: reportEditorError,
      }),
      // Each write reaches the search-index lists as soon as it is answered, here
      // rather than in the session's acknowledgement, which a session the writer
      // has left by then never reaches.
      transport: {
        create: async (payload: EditorCreatePayload) => {
          const current = transport.current;
          if (current.postType === 'page') {
            const { pages } = await current.addPage({
              page: { ...payload, status: pageStatus(payload.status) },
              sessionExpiryRedirect: false,
            });
            return listed('pages', pages[0]);
          }
          const { posts } = await current.addPost({
            post: payload,
            sessionExpiryRedirect: false,
          });
          return listed('posts', posts[0]);
        },
        update: async (prepared: EditorEditPayload, options: PostWriteOptions) => {
          const current = transport.current;
          let payload = prepared;
          if (shared.current.sharedBody) {
            const version = await shared.current.saveSharedBody?.();
            if (version && isLaterVersionToken(version, payload.updated_at)) {
              payload = { ...payload, updated_at: version };
            }
          }
          if (current.postType === 'page') {
            const { pages } = await current.editPage({
              page: { ...payload, status: pageStatus(payload.status) },
              options,
              sessionExpiryRedirect: false,
            });
            return listed('pages', pages[0]);
          }
          const { posts } = await current.editPost({
            post: payload,
            options,
            sessionExpiryRedirect: false,
          });
          return listed('posts', posts[0]);
        },
        read: async (id) => {
          const current = transport.current;
          const data = await current.fetchApi<EditorReadResponse>(
            editorRead(current.postType, id).url,
            EDITOR_REQUEST_OPTIONS,
          );
          return recordIn(current.postType, data);
        },
        generateSlug: (text, postId) =>
          transport.current.generateSlug({
            type: 'post',
            text,
            id: postId ?? undefined,
            sessionExpiryRedirect: false,
          }),
      },
    }),
  );

  // Disposal is deferred by a tick: StrictMode tears an effect down and sets it
  // up again in the same commit, and that must not dispose a live session.
  const pendingDispose = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    clearTimeout(pendingDispose.current);
    return () => {
      pendingDispose.current = setTimeout(() => session.dispose());
    };
  }, [session]);

  // A closing or backgrounded tab never unmounts the editor, and a discarded one never fires `pagehide`.
  // Unmounting flushes too: a reload can follow it before the deferred disposal runs.
  useEffect(() => {
    const flush = () => session.flushLocalRevision();
    const flushWhenHidden = () => {
      if (document.visibilityState === 'hidden') {
        flush();
      }
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', flushWhenHidden);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', flushWhenHidden);
      flush();
    };
  }, [session]);

  const view = useSyncExternalStore(session.subscribe, session.getView);
  const {
    state,
    pendingSave,
    title: engineTitle,
    slug,
    settings,
    publishTime,
    featureImageAlt,
    featureImageCaption,
    newerVersionAvailable,
  } = view;

  // The view keeps its identity until one of the values it publishes
  // changes, so it stands in for all of them as a dependency.
  const isDirtyNow = useCallback(() => view.isDirty, [view]);

  const stageSettings = session.patchFields;

  const editPublishedAt = useCallback(
    (next: string) => {
      const before = session.getPublishedAt();
      session.editPublishedAt(next);
      const after = session.getPublishedAt();
      // The field commits on blur, so most commits carry the time already held.
      if (before === after) {
        return;
      }
      session.commitSettings();
    },
    [session],
  );

  const commitSettings = useCallback(() => session.commitSettings(), [session]);
  const commitField = useCallback(() => session.commitField(), [session]);

  const editSettings = useCallback(
    (patch: EditorSettingsPatch) => {
      stageSettings(patch);
      session.commitSettings();
    },
    [session, stageSettings],
  );

  // The saved record: the same query key the screen loaded with, so an existing
  // post shares one cache entry and a created one starts observing its own. The
  // loader has just read it, so mounting here starts no read of its own: after a
  // failed opening read it would only repeat the request that failed.
  const postQuery = useEditorPost(persistedId ?? '', {
    enabled: postType === 'post' && !!persistedId,
    defaultErrorHandler: false,
    refetchOnMount: false,
    requestOptions: EDITOR_REQUEST_OPTIONS,
  });
  const pageQuery = useEditorPage(persistedId ?? '', {
    enabled: postType === 'page' && !!persistedId,
    defaultErrorHandler: false,
    refetchOnMount: false,
    requestOptions: EDITOR_REQUEST_OPTIONS,
  });
  const saved = postType === 'page' ? pageQuery.data?.pages[0] : postQuery.data?.posts[0];

  // Only the version the session holds may replace what the screen describes. A
  // refused read is offered again as the engine moves on: a landing save may claim it.
  const acceptedRead = useRef<EditorRecord | undefined>(undefined);
  useEffect(() => {
    if (!saved || saved === acceptedRead.current) {
      return;
    }
    if (session.recordRefetched(saved)) {
      acceptedRead.current = saved;
      setLoadedRecord(saved);
      // someone else in the room saved a title this writer hadn't changed
      if (shared.current.sharedBody) {
        const liveTitle = session.getLiveTitle();
        setTitle(liveTitle === DEFAULT_TITLE ? '' : liveTitle);
      }
    }
  }, [saved, session, state]);

  const landingReport = useCallback(
    (
      source: ReloadSource,
      fresh: EditorRecord,
      startedAt: number,
      withdrawn: boolean,
    ): Omit<ReloadReport, 'outcome'> => {
      const snapshot = session.getSaveSnapshot();
      const unsaved = session.hasUnsavedContent();
      // By version alone, while a save is out too: the copy stays unread either way, though
      // it may be that save's own write before its answer.
      const newer = isLaterToken(fresh.updated_at, snapshot.updatedAt);
      // Lengths only where a report can follow: they read the whole document.
      const reportable = unsaved || (newer && withdrawn);
      const length = (heading: string, lexical: string | null) =>
        reportable ? contentToText(heading === DEFAULT_TITLE ? '' : heading, lexical).length : 0;
      return {
        source,
        postType,
        postStatus: snapshot.status,
        unsaved,
        unsavedMs: session.unsavedFor(),
        newer,
        saveInFlight: SAVING.has(session.getState().kind),
        charsBefore: length(session.getFields().title, session.getLiveLexical()),
        charsAfter: length(fresh.title, fresh.lexical ?? null),
        readMs: Date.now() - startedAt,
      };
    },
    [postType, session],
  );

  // Its own request: a query refetch would land before the session could refuse the copy.
  const reload = useCallback(
    async ({ source, discardUnsaved, onlyIf }: DocumentReloadOptions): Promise<ReloadOutcome> => {
      if (!persistedId) {
        return 'failed';
      }
      const startedAt = Date.now();
      // Whatever the writer does to the document from here on is not what they chose to discard.
      const readAtVersion = session.getSaveSnapshot().version;

      // The writer may leave while the read is out. Whatever it finds no longer
      // concerns them, and the query belongs to whatever editor opens the post next:
      // cancelling its opening read would revert it to the copy cached before that read.
      const left = () => session.getState().kind === 'disposed';
      const { url, queryKey } = editorRead(postType, persistedId);
      let data: EditorReadResponse;
      try {
        data = await fetchApi<EditorReadResponse>(url, EDITOR_REQUEST_OPTIONS);
      } catch (error) {
        if (left()) {
          return 'abandoned';
        }
        return error instanceof APIError && error.response?.status === 404 ? 'gone' : 'failed';
      }
      if (left()) {
        return 'abandoned';
      }

      let fresh = recordIn(postType, data);
      if (!fresh) {
        return 'gone';
      }

      // Before adopting: an older refetch must not land after the seed below, and an
      // edit made while this waits must reach the session's own refusal.
      await queryClient.cancelQueries({ queryKey, exact: true });
      if (left()) {
        return 'abandoned';
      }

      // A normal detail refetch may have completed while this isolated reload was
      // in flight. Never replace a version we already know is newer.
      const cachedData = queryClient.getQueryData<EditorReadResponse>(queryKey);
      const cached = recordIn(postType, cachedData);
      if (cachedData && isLaterVersion(cached, fresh)) {
        data = cachedData;
        fresh = cached;
      }

      const withdrawn = onlyIf?.() === false;
      // What the copy meets, measured before it can replace anything.
      const landing = landingReport(source, fresh, startedAt, withdrawn);
      if (withdrawn) {
        // Not taken, but still news: a later version shows the newer-version notice once clean.
        if (session.isBehind(fresh)) {
          session.recordRefetched(fresh);
        }
        reportReload({ ...landing, outcome: 'withdrawn' });
        return 'withdrawn';
      }
      if (!session.recordReloaded(fresh, { discardUnsaved, readAtVersion })) {
        const superseded = session.getSaveSnapshot().version !== readAtVersion;
        reportReload({ ...landing, outcome: superseded ? 'superseded' : 'refused' });
        return superseded ? 'superseded' : 'failed';
      }
      // The loader owns the same query. Seed it with the accepted document so a
      // quick close and reopen cannot resurrect the stale version it first read.
      queryClient.setQueryData(queryKey, data);
      setTitle(fresh.title === DEFAULT_TITLE ? '' : fresh.title);
      setInitialLexical(fresh.lexical ?? null);
      setLoadedRecord(fresh);
      setContentKey((key) => key + 1);
      // Once the document is replaced and remounting, so a report cannot stand in its way.
      reportReload({ ...landing, outcome: 'reloaded' });
      return 'reloaded';
    },
    [fetchApi, landingReport, persistedId, postType, queryClient, session],
  );

  // The loaded copy can be behind the session's own saves; the session then refuses it.
  const revert = useCallback((): boolean => {
    if (!loadedRecord || !session.recordReloaded(loadedRecord, { discardUnsaved: true })) {
      return false;
    }
    setTitle(loadedRecord.title === DEFAULT_TITLE ? '' : loadedRecord.title);
    setInitialLexical(loadedRecord.lexical ?? null);
    setContentKey((key) => key + 1);
    return true;
  }, [loadedRecord, session]);

  // Its own request, and nothing is adopted: the document may hold unsaved work.
  const hasNewerVersion = useCallback(async (): Promise<boolean | null> => {
    if (!persistedId) {
      return false;
    }
    try {
      const { url } = editorRead(postType, persistedId);
      const data = await fetchApi<EditorReadResponse>(url, EDITOR_REQUEST_OPTIONS);
      const fresh = recordIn(postType, data);
      return !!fresh && session.isBehind(fresh);
    } catch (error) {
      // A post that is gone has no later version; any other failure tells nothing.
      return error instanceof APIError && error.response?.status === 404 ? false : null;
    }
  }, [fetchApi, persistedId, postType, session]);

  // The editor surface re-seeds from the restored content in one commit with the
  // record it was saved onto, so the feature image is read back from that record.
  // A restore that did not persist leaves the surface as it was.
  const restoreRevision = useCallback(
    async (restored: RestoredRevision): Promise<boolean> => {
      const persisted = await session.restoreRevision(restored);
      if (!persisted) {
        return false;
      }
      // The session normalizes a blank restored title, so the surface reads it back.
      const fields = session.getFields();
      setTitle(fields.title === DEFAULT_TITLE ? '' : fields.title);
      setInitialLexical(restored.lexical);
      setLoadedRecord((current) =>
        current ? { ...current, ...restored, title: fields.title } : current,
      );
      setContentKey((key) => key + 1);
      return true;
    },
    [session],
  );

  const contentText = useCallback(
    () => contentToText(title, session.getLiveLexical()),
    [session, title],
  );

  // Read as `contentKey` moves, not at each render: a render between the replacement
  // and the remount must keep the outgoing surface on its own epoch.
  const [surface, setSurface] = useState(() => ({
    key: contentKey,
    epoch: session.documentEpoch(),
  }));
  if (surface.key !== contentKey) {
    setSurface({ key: contentKey, epoch: session.documentEpoch() });
  }
  const { epoch } = surface;

  const isNew = !record;
  const onTitleChange = useCallback(
    (next: string) => {
      if (session.patchTitle(next, epoch)) {
        setTitle(next);
      }
    },
    [epoch, session],
  );

  const onExcerptChange = useCallback(
    (next: string) => void session.patchExcerpt(next, epoch),
    [epoch, session],
  );

  const onTitleBlur = useCallback(() => {
    if (session.commitTitle(title, epoch)) {
      session.commitField();
    }
  }, [epoch, session, title]);

  const onLexicalChange = useCallback(
    (lexical: unknown) => {
      // a shared body is saved by the server as it changes
      if (session.patchLexical(lexical, epoch) && !shared.current.sharedBody) {
        session.dispatchAutosave();
      }
    },
    [epoch, session],
  );

  const onSecondaryChange = useCallback(
    (lexical: unknown) => void session.setBaseline(lexical as LexicalInput, epoch),
    [epoch, session],
  );

  const onSecondaryError = useCallback(() => void session.baselineFailed(epoch), [epoch, session]);

  const dispatchPublish = useMemo(
    () =>
      createPublishDispatcher({
        publish: session.dispatchPublish,
        schedule: session.dispatchSchedule,
        revert: session.dispatchRevert,
      }),
    [session],
  );

  const retrySave = useCallback(() => void session.retrySave(), [session]);

  // Sign-in asked for outside the engine shares the engine's dialog; whichever way
  // it ends answers every request waiting on it.
  const reauthWaiters = useRef<Array<(signedIn: boolean) => void>>([]);
  const [reauthRequested, setReauthRequested] = useState(false);
  const settleReauthRequests = useCallback((signedIn: boolean) => {
    const waiters = reauthWaiters.current;
    reauthWaiters.current = [];
    setReauthRequested(false);
    for (const resolve of waiters) {
      resolve(signedIn);
    }
  }, []);
  // A room told this editor the post has a later version. The session takes it as
  // its own; when the change was to other fields than the body, the post is read
  // again so the screen shows them.
  const adoptVersion = useCallback(
    (updatedAt: string, change: 'body' | 'other') => {
      session.adoptVersion(updatedAt);
      if (change === 'other' && persistedId) {
        void queryClient.invalidateQueries({
          queryKey: editorRead(postType, persistedId).queryKey,
          exact: true,
        });
      }
    },
    [persistedId, postType, queryClient, session],
  );

  const requestReauth = useCallback(
    () =>
      new Promise<boolean>((resolve) => {
        reauthWaiters.current.push(resolve);
        setReauthRequested(true);
      }),
    [],
  );
  const reauthSucceeded = useCallback(() => {
    session.reauthSucceeded();
    settleReauthRequests(true);
  }, [session, settleReauthRequests]);
  const reauthAbandoned = useCallback(() => {
    session.reauthAbandoned();
    settleReauthRequests(false);
  }, [session, settleReauthRequests]);
  // A request still waiting when the editor goes is answered rather than left hanging.
  useEffect(() => () => settleReauthRequests(false), [settleReauthRequests]);
  const reauthOpen = state.kind === 'reauth-pending' || reauthRequested;

  const excerpt = settings.custom_excerpt ?? '';
  const bind = useMemo<EditorSessionBinding>(
    () => ({
      title,
      excerpt,
      initialLexical,
      onTitleChange,
      onTitleBlur,
      onExcerptChange,
      onLexicalChange,
      onSecondaryChange,
      onSecondaryError,
    }),
    [
      excerpt,
      initialLexical,
      onExcerptChange,
      onLexicalChange,
      onSecondaryChange,
      onSecondaryError,
      onTitleBlur,
      onTitleChange,
      title,
    ],
  );

  // `react-hooks/exhaustive-deps` is off repo-wide: every member below is either
  // listed here or reached through `session`, which never changes.
  return useMemo<EditorSessionHandle>(
    () => ({
      bind,
      state,
      pendingSave,
      persistedId,
      createdId: isNew ? persistedId : null,
      isDirty: isDirtyNow,
      contentKey,
      loadedRecord,
      hasUnsavedContent: session.hasUnsavedContent,
      unsavedFor: session.unsavedFor,
      saveField: session.saveField,
      contentText,
      reload,
      hasNewerVersion,
      revert,
      newerVersionAvailable,
      restoreRevision,
      patchFeatureImage: session.patchFeatureImage,
      documentEpoch: session.documentEpoch,
      featureImageAlt,
      featureImageCaption,
      settings,
      editSettings,
      stageSettings,
      commitSettings,
      commitField,
      title: engineTitle,
      slug,
      editSlug: session.editSlug,
      publishTime,
      editPublishedAt,
      getSaveSnapshot: session.getSaveSnapshot,
      getLiveLexical: session.getLiveLexical,
      retrySave,
      invalidField: session.invalidField,
      saveExplicit: session.dispatchExplicit,
      dispatchPublish,
      reauthOpen,
      requestReauth,
      adoptVersion,
      reauthSucceeded,
      reauthAbandoned,
      leaveRequested: session.leaveRequested,
      dispose: session.dispose,
    }),
    [
      bind,
      commitField,
      commitSettings,
      contentKey,
      contentText,
      dispatchPublish,
      editPublishedAt,
      editSettings,
      engineTitle,
      featureImageAlt,
      featureImageCaption,
      hasNewerVersion,
      isDirtyNow,
      isNew,
      loadedRecord,
      newerVersionAvailable,
      persistedId,
      publishTime,
      reload,
      restoreRevision,
      retrySave,
      revert,
      session,
      settings,
      slug,
      stageSettings,
      state,
      pendingSave,
      reauthOpen,
      reauthAbandoned,
      reauthSucceeded,
      requestReauth,
      adoptVersion,
    ],
  );
}
