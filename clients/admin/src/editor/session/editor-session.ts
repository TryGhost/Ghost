import { createChangeTracker, sameFieldValue } from '@/editor/engine/change-tracker';
import { createSlugMachine } from '@/editor/engine/slug-machine';
import {
  DEFAULT_TITLE,
  createSaveEngine,
  isCollisionToken,
  isSettingsOnly,
  zeroMilliseconds,
  type ConfirmOutcome,
  type LeaveDecision,
  type PersistedIdentity,
  type PendingSave,
  type PostStatus,
  type PrepareOutcome,
  type PublishOptions,
  type ReloadOptions,
  type SaveCompletion,
  type ScheduleOptions,
  type SaveEngineState,
  type SaveFailure,
  type SaveOutcome,
  type SaveRequest,
  type SaveResult,
} from '@/editor/engine/save-engine';
import type {
  BodyDivergence,
  ChangeReasonCode,
  EditablePostPatch,
  EditablePostProjection,
  ProjectionKey,
  RestoredRevision,
  RevisionProjection,
} from '@/editor/engine/change-tracker';
import type { LexicalInput } from '@/editor/engine/lexical-compare';
import { pick } from '@/editor/engine/pick';
import type { LocalRevisionDraft, LocalRevisionWriter } from '@/editor/local-revisions';
import type { PostWriteOptions } from '@tryghost/admin-x-framework/api/post-contract';
import type { EditorErrorContext } from '@/editor/report-error';
import { toSaveError } from './error-mapping';
import { createSlugPort } from './slug-port';
import { buildSaveSnapshot, type EditorSaveSnapshot } from './snapshot';
import { latestRevisionOf, newPostProjection, projectionOf, type EditorRecord } from './projection';
import {
  SETTINGS_FIELD_KEYS,
  VALIDATED_SETTINGS_FIELD_KEYS,
  identityFor,
  invalidField,
  tiersIncomplete,
  validatedFieldsOf,
  type EditorSettingsPatch,
  type InvalidField,
  type EditorSettingsFields,
  type SettingsFieldKey,
} from './settings-fields';
import type { EditorCreatePayload, EditorEditPayload, EditorWritableData } from './write-payload';

export type { EditorCreatePayload, EditorEditPayload } from './write-payload';

/** What a manual slug edit did, so the input can revert and report a failure. */
type SlugEditOutcome = 'applied' | 'unchanged' | 'failed';

/** The full acknowledged record travels with the result so reconcile can rebase on it. */
export interface EditorSaveResult extends SaveResult {
  post: EditorRecord;
}

/** A failed request with the post it was for: its server id, if any, and its persisted status. */
export interface EditorSaveFailure extends SaveFailure {
  readonly postId: string | null;
  readonly status: PostStatus;
}

/** A leave the writer has to confirm, with why the tracker holds the post dirty. */
export interface EditorLeaveConfirmation {
  readonly postId: string | null;
  readonly status: PostStatus;
  readonly engineState: SaveEngineState['kind'];
  readonly reasons: ChangeReasonCode[];
  readonly dirtyFields: ProjectionKey[];
  readonly bodyDiff: BodyDivergence | null;
}

/** Fields the engine writes onto the request rather than reading from the live post. */
const AUTHORED_KEYS = ['title', 'slug'] as const;

type AuthoredFields = Pick<EditablePostProjection, (typeof AUTHORED_KEYS)[number]>;

interface PreparedWrite extends SaveRequest<EditorSaveSnapshot> {
  /** What the request submits, for the tracker's three-way rebase. */
  projection: EditablePostPatch;
  /** What the live post held for the authored fields when the request was built. */
  authoredFrom: AuthoredFields;
  /** The edit version the request was built at, for the settings adoption guard. */
  builtAtVersion: number;
  options: PostWriteOptions;
}

/** `isCreate` picks the transport call, and with it the payload's identity. */
export type PreparedSave =
  | (PreparedWrite & { isCreate: true; payload: EditorCreatePayload })
  | (PreparedWrite & { isCreate: false; payload: EditorEditPayload });

const MISSING_COLLISION_TOKEN = 'Cannot save without the version this post was loaded at.';
const SAVED_ELSEWHERE = 'A newer version of this post was saved since it was opened.';

function preparedOrInvalid(
  prepared: PreparedSave,
  invalid: string | null,
): PrepareOutcome<PreparedSave> {
  return invalid
    ? { ok: false, error: { kind: 'validation', message: invalid } }
    : { ok: true, prepared };
}

export interface EditorSessionTransport {
  create: (payload: EditorCreatePayload) => Promise<EditorRecord | undefined>;
  update: (
    payload: EditorEditPayload,
    options: PostWriteOptions,
  ) => Promise<EditorRecord | undefined>;
  generateSlug: (text: string, postId: string | null) => Promise<string>;
  /** The post as the server holds it now. */
  read: (id: string) => Promise<EditorRecord | undefined>;
}

export interface EditorSessionOptions {
  record?: EditorRecord;
  siteUrl?: string;
  /** Authors the create. Core rejects an Author's or Contributor's create without it. */
  currentUserId?: string;
  saveFailureMessage: string;
  /** Reads the autosave debounce in milliseconds; defaults to the engine's 3 seconds. */
  autosaveDebounceMs?: () => number | undefined;
  transport: EditorSessionTransport;
  /** Called once the create acknowledges; the caller replaces the URL. */
  onIdAcquired: (id: string) => void;
  /** Called with the record the server answered each acknowledged save with. */
  onSaveAcknowledged?: (saved: EditorRecord) => void;
  onError: (error: unknown, context?: EditorErrorContext) => void;
  /** Called once per request that settled as failed. */
  onSaveFailed?: (failure: EditorSaveFailure) => void;
  /** Called when a leave request answers `confirm`. */
  onLeaveConfirmed?: (leave: EditorLeaveConfirmation) => void;
  /** Keeps local copies of a draft that holds unsaved work. */
  localRevisions?: LocalRevisionWriter;
  /**
   * Whether the body is a document shared with other editors, which the server
   * loads and saves. A session never sends a shared body or counts it as unsaved.
   * Read each time it is asked: a post can stop being shared while it is open.
   */
  sharedBody?: () => boolean;
}

/** The state React renders, published together after a session change. */
export interface EditorSessionView {
  readonly state: SaveEngineState;
  readonly pendingSave: PendingSave | null;
  readonly isDirty: boolean;
  /** The title the engine holds, which is DEFAULT_TITLE while the input is blank. */
  readonly title: string;
  readonly slug: string;
  readonly settings: EditorSettingsFields;
  readonly publishTime: { status: PostStatus; publishedAt: string | null };
  /** The feature image's alt text and caption, another writer's once adopted. */
  readonly featureImageAlt: string | null;
  readonly featureImageCaption: string | null;
  /** A refused read carried a later version; only while nothing is unsaved and no save is under way. */
  readonly newerVersionAvailable: boolean;
}

export interface EditorSession {
  getState: () => SaveEngineState;
  /** A stable snapshot until one of the rendered values changes. */
  getView: () => EditorSessionView;
  /** Notified after engine, dirtiness, slug, settings or publish-time changes. */
  subscribe: (listener: () => void) => () => void;
  getSaveSnapshot: () => EditorSaveSnapshot;
  isDirty: () => boolean;
  /** Dirty for a reason other than the failed save itself: work a reload would discard. */
  hasUnsavedContent: () => boolean;
  /**
   * Moves with each replacement of the document. Entry points given an epoch drop the change
   * and return false when it is not the current one, or while a restore saves.
   */
  documentEpoch: () => number;
  patchTitle: (title: string, epoch?: number) => boolean;
  patchExcerpt: (excerpt: string, epoch?: number) => boolean;
  patchFeatureImage: (
    patch: Partial<
      Pick<EditablePostProjection, 'feature_image' | 'feature_image_alt' | 'feature_image_caption'>
    >,
    epoch?: number,
  ) => boolean;
  /** Stages settings-panel fields; outstanding changes enter the next save payload. */
  patchFields: (patch: EditorSettingsPatch) => void;
  /** The live value of every settings field, for the sidebar's inputs. */
  getFields: () => EditablePostProjection;
  /**
   * Stages the publish time. It is the save engine's command target rather than
   * a settings field, so it has its own writer instead of `patchFields`.
   */
  editPublishedAt: (publishedAt: string) => void;
  /** The publish time the writer is looking at, staged edit included. */
  getPublishedAt: () => string | null;
  /** Requests a field save for a canvas edit: a draft saves it, any other status keeps it for Update. */
  commitField: () => void;
  /** A field save whose completion the caller acts on, such as a lost lease's flush. */
  saveField: () => Promise<SaveCompletion>;
  /** Requests a settings save: a draft saves the whole document, any other status the changed settings alone. */
  commitSettings: () => void;
  /** The slug the machine holds, which a title commit moves without a field patch. */
  getSlug: () => string;
  /** Routes a manual slug edit through the slug machine, then the same save policy. */
  editSlug: (input: string) => Promise<SlugEditOutcome>;
  patchLexical: (lexical: unknown, epoch?: number) => boolean;
  /** Writes a revision's fields into the post and saves them; true once persisted. */
  restoreRevision: (restored: RestoredRevision) => Promise<boolean>;
  setBaseline: (lexical: LexicalInput, epoch?: number) => boolean;
  baselineFailed: (epoch?: number) => boolean;
  commitTitle: (title: string, epoch?: number) => boolean;
  dispatchAutosave: () => void;
  dispatchExplicit: () => Promise<SaveCompletion>;
  /** Retries a failed save: a settings save on a post that is not a draft as one, else explicitly. */
  retrySave: () => Promise<SaveCompletion>;
  /** The field an explicit save of the live document would be refused over, by the save's own validator. */
  invalidField: () => InvalidField | null;
  dispatchPublish: (options?: PublishOptions) => Promise<SaveCompletion>;
  dispatchSchedule: (options: ScheduleOptions) => Promise<SaveCompletion>;
  dispatchRevert: () => Promise<SaveCompletion>;
  getLiveLexical: () => string | null;
  recordRefetched: (record: EditorRecord) => boolean;
  /** The title as this session holds it, which a refetch can change while the body is shared. */
  getLiveTitle: () => string;
  /**
   * Takes a later version of the post as the one this session's next save is made
   * from. Only for a version whose changes this document already has: the server's
   * save of a body shared with other editors, or a save of other fields that a
   * refetch is about to bring.
   */
  adoptVersion: (updatedAt: string) => void;
  /**
   * Whether `record` is a later version of this post than the one the document was read or saved
   * at. False while a save is out, and for the copy a save whose answer was lost would have left:
   * either may be what the record shows.
   */
  isBehind: (record: EditorRecord) => boolean;
  /** Replaces the whole document when the server copy safely advances this session. */
  recordReloaded: (record: EditorRecord, options?: ReloadOptions) => boolean;
  reauthSucceeded: () => void;
  reauthAbandoned: () => void;
  leaveRequested: () => Promise<LeaveDecision>;
  /** Writes the draft's local copy now if it holds unsaved work, for a page that is going away. */
  flushLocalRevision: () => void;
  /** How long the document has been unsaved, since it last was not; null while nothing is. */
  unsavedFor: () => number | null;
  dispose: () => void;
}

/** Body reasons that stand for the writer's edits; a pending baseline is load-time normalization. */
const BODY_WORK_REASONS: ReadonlySet<ChangeReasonCode> = new Set([
  'SCRATCH_DIVERGED_FROM_SECONDARY',
  'BASELINE_FAILED',
  'LEXICAL_PARSE_FAILED',
]);

// Core stores the alt text and caption beside the post, so a read at the held
// token can carry another writer's edit to them, as it can to the settings.
const ADOPTED_KEYS = [
  ...SETTINGS_FIELD_KEYS,
  'feature_image_alt',
  'feature_image_caption',
] as const;

type AdoptedKey = (typeof ADOPTED_KEYS)[number];

/** What a local copy carries besides the body. */
const COPIED_FIELD_KEYS = [
  'title',
  'slug',
  'tags',
  'custom_excerpt',
  'feature_image',
  'feature_image_alt',
  'feature_image_caption',
  'authors',
] as const;

/** States a save stays stuck in until the writer acts. `error` is re-entered by every retry. */
const STUCK_ENGINE_STATES: ReadonlySet<SaveEngineState['kind']> = new Set([
  'reauth-pending',
  'conflict',
  'halted',
  'crashed',
]);

/** Stages one dirty settings field into both the submitted projection and the payload. */
function stageSettingsField<Key extends SettingsFieldKey>(
  key: Key,
  fields: EditorSettingsFields,
  projection: EditablePostPatch,
  payload: EditorWritableData,
): void {
  projection[key] = fields[key];
  payload[key] = identityFor(key, fields);
}

/**
 * Whether two publish times name the same minute. The fields commit at minute
 * granularity, so the seconds a save stamped are not a difference the writer made.
 */
function sameMinute(left: string | null, right: string | null): boolean {
  if (left === null || right === null) {
    return left === right;
  }
  const a = Date.parse(left);
  const b = Date.parse(right);
  return !Number.isNaN(a) && !Number.isNaN(b) && Math.floor(a / 60000) === Math.floor(b / 60000);
}

/** Whether a record's collision token predates the one already held. */
export function isOlderToken(candidate: string, held: string | null): boolean {
  if (!held) {
    return false;
  }
  const candidateTime = Date.parse(candidate);
  const heldTime = Date.parse(held);
  return !Number.isNaN(candidateTime) && !Number.isNaN(heldTime) && candidateTime < heldTime;
}

/** Whether a record's collision token names the version already held. */
function isHeldToken(candidate: string | null | undefined, held: string | null): boolean {
  return (
    isCollisionToken(candidate) &&
    isCollisionToken(held) &&
    Date.parse(candidate) === Date.parse(held)
  );
}

/** Whether a collision token names a version later than another; any token is later than none. */
function isLaterToken(candidate: string | null, than: string | null): boolean {
  return (
    isCollisionToken(candidate) &&
    (!than || (isCollisionToken(than) && Date.parse(candidate) > Date.parse(than)))
  );
}

/**
 * Composes the change tracker, slug machine and save engine into one editing
 * session: one per opened post, never shared between two new posts.
 */
export function createEditorSession({
  record,
  siteUrl,
  currentUserId,
  saveFailureMessage,
  autosaveDebounceMs,
  transport,
  onIdAcquired,
  onSaveAcknowledged,
  onError,
  onSaveFailed,
  onLeaveConfirmed,
  localRevisions,
  sharedBody = () => false,
}: EditorSessionOptions): EditorSession {
  let identity: PersistedIdentity = record
    ? { id: record.id, updatedAt: record.updated_at ?? '' }
    : { id: null, updatedAt: null };
  // Core allows a post with no updated_at, as imported posts can be, and skips its
  // collision check for an update without one; the first save stamps it.
  let requiresUpdatedAt = !record || Boolean(record.updated_at);
  let status: PostStatus = record?.status ?? 'draft';
  let publishedAt: string | null = record?.published_at ?? null;
  // Retain the writer's choice through older saves, even when it matches a refetch.
  let stagedPublishedAt: string | null = null;
  let publishedAtEditedAt = 0;
  let live: EditablePostProjection = record
    ? projectionOf(record)
    : newPostProjection(currentUserId);
  let latestRevision: RevisionProjection | null = latestRevisionOf(record);
  let version = 0;
  let epoch = 0;
  let disposed = false;
  // A proposal is unsaved work before it becomes a sanitized document field.
  const pendingSlugEdits = new Set<symbol>();
  // The version each adoptable field was last edited at by the writer. Adopting
  // is not an edit, so a snapshot of the live values could not answer this.
  const writerEdits = new Map<AdoptedKey, number>();
  // The version the in-flight request was built at, or null when none is.
  let inFlightSince: number | null = null;
  // The excerpt under the title is canvas content: a settings save leaves it for Update.
  let excerptOnCanvas = false;
  // A restore's own save holds the revision, not the writer's work.
  let restoringRevision = false;
  // The last body the mounted surface reported while a restore saved, kept if it fails.
  let bodyDuringRestore: string | null = null;
  // A failing save re-enters a held conflict; one copy per conflict is enough.
  let flushedConflictError: unknown = null;
  // The engine is holding an error a settings save met.
  let refusedSettings = false;
  // The latest version a refused read carried; stale once the held token reaches it.
  let newerVersion: string | null = null;
  // When the document last went from nothing unsaved to something.
  let unsavedSince: number | null = null;
  // The first edit since the last save was sent, which that save does not carry; it also
  // covers edits after a failed send whose write is later read back as landed.
  let editedInFlightAt: number | null = null;

  function edited(): void {
    version += 1;
    editedInFlightAt ??= Date.now();
  }

  function livePublishedAt(): string | null {
    return stagedPublishedAt ?? publishedAt;
  }

  function releaseSavedPublishTime(): void {
    if (
      sameMinute(stagedPublishedAt, publishedAt) &&
      (inFlightSince === null || publishedAtEditedAt <= inFlightSince)
    ) {
      stagedPublishedAt = null;
    }
  }

  const tracker = createChangeTracker({ siteUrl, ownsBody: () => !sharedBody() });
  tracker.load(identity.id, live);

  const machine = createSlugMachine({
    generateSlug: (text) => transport.generateSlug(text, identity.id),
    onListenerError: onError,
  });
  machine.loaded({ slug: live.slug, title: live.title });

  const slug = createSlugPort(machine);

  const changeListeners = new Set<() => void>();
  let view: EditorSessionView;

  function notifyChanged(): void {
    if (disposed) {
      return;
    }
    const state = engine.getState();
    const pending = engine.getPendingSave();
    // getPendingSave() allocates per call; typing more body text must not
    // republish an otherwise unchanged React snapshot.
    const pendingSave =
      view?.pendingSave?.blockedBy === pending?.blockedBy ? (view?.pendingSave ?? null) : pending;
    const isDirty = getSnapshot().isDirty;
    unsavedSince = isDirty ? (unsavedSince ?? Date.now()) : null;
    const currentSlug = machine.getState().slug;
    const currentPublishedAt = livePublishedAt();
    const settings =
      view && SETTINGS_FIELD_KEYS.every((key) => view.settings[key] === live[key])
        ? view.settings
        : pick(live, SETTINGS_FIELD_KEYS);
    const publishTime =
      view &&
      view.publishTime.status === status &&
      view.publishTime.publishedAt === currentPublishedAt
        ? view.publishTime
        : { status, publishedAt: currentPublishedAt };
    // While a save is under way, the later version may be its own read before its answer.
    const newerVersionAvailable =
      (state.kind === 'idle' || state.kind === 'debouncing') &&
      !isDirty &&
      isLaterToken(newerVersion, identity.updatedAt);

    // Body edits need no new React snapshot while the rendered values stay the
    // same. Keep nested settings and time references stable across engine events.
    if (
      view &&
      view.state === state &&
      view.pendingSave === pendingSave &&
      view.isDirty === isDirty &&
      view.title === live.title &&
      view.slug === currentSlug &&
      view.settings === settings &&
      view.publishTime === publishTime &&
      view.featureImageAlt === live.feature_image_alt &&
      view.featureImageCaption === live.feature_image_caption &&
      view.newerVersionAvailable === newerVersionAvailable
    ) {
      return;
    }
    view = {
      state,
      pendingSave,
      isDirty,
      title: live.title,
      slug: currentSlug,
      settings,
      publishTime,
      featureImageAlt: live.feature_image_alt,
      featureImageCaption: live.feature_image_caption,
      newerVersionAvailable,
    };
    for (const listener of changeListeners) {
      try {
        listener();
      } catch (error) {
        onError(error);
      }
    }
  }

  // A surface seeded before the document was last replaced shows a copy that is gone;
  // while a restore saves, the surface still shows the copy the revision replaces.
  function superseded(from: number | undefined): boolean {
    return from !== undefined && (from !== epoch || restoringRevision);
  }

  function patchLive(patch: EditablePostPatch): void {
    const before = live;
    live = { ...live, ...patch };
    edited();
    for (const key of ADOPTED_KEYS) {
      // Re-emitting a value the field already holds is not an edit, and a
      // relation re-emitted as a fresh array holds the same value.
      if (patch[key] !== undefined && !sameFieldValue(key, before[key], patch[key])) {
        writerEdits.set(key, version);
      }
    }
    tracker.setLive(identity.id, patch);
    notifyChanged();
    recordLocalRevision();
  }

  // A save writes a title and slug the writer never typed: the request's own
  // default title and generated slug, then whatever the server normalized them
  // to. The live document adopts those, or the rebase keeps the superseded local
  // value forever -- but only where the writer has not moved past them, which is
  // the same rule the rebase applies. Adopting is not an edit, so the version the
  // request was built against must not move.
  function adoptWhereUnchanged(
    before: Partial<AuthoredFields>,
    next: Partial<AuthoredFields>,
  ): void {
    for (const key of AUTHORED_KEYS) {
      const value = next[key];
      const was = before[key];
      if (
        value === undefined ||
        was === undefined ||
        value === was ||
        !sameFieldValue(key, live[key], was)
      ) {
        continue;
      }
      live = { ...live, [key]: value };
      tracker.setLive(identity.id, { [key]: value });
    }
  }

  // The one rule both adoption paths ask, so a refetch and an acknowledgement
  // cannot disagree about who owns a field.
  function isAdoptable(key: AdoptedKey): boolean {
    if (tracker.isFieldDirty(key)) {
      return false;
    }
    return inFlightSince === null || (writerEdits.get(key) ?? 0) <= inFlightSince;
  }

  // The server's copy of an adoptable field the writer has not moved past wins,
  // the same rule the authored fields use: without it a value the server
  // normalized or someone else changed reads as a local edit for good.
  function adoptFields(
    next: EditablePostProjection,
    adoptable: (key: AdoptedKey) => boolean,
  ): void {
    const patch: Record<string, unknown> = {};
    for (const key of ADOPTED_KEYS) {
      if (adoptable(key) && live[key] !== next[key]) {
        patch[key] = next[key];
      }
    }
    if (Object.keys(patch).length === 0) {
      return;
    }
    live = { ...live, ...patch };
    tracker.setLive(identity.id, patch);
  }

  function heldForUpdate(key: SettingsFieldKey): boolean {
    return key === 'custom_excerpt' && excerptOnCanvas;
  }

  // What a settings save on a post that is not a draft would carry.
  function settingsDirty(): boolean {
    return (
      stagedPublishedAt !== null ||
      pendingSlugEdits.size > 0 ||
      tracker.isFieldDirty('slug') ||
      SETTINGS_FIELD_KEYS.some((key) => !heldForUpdate(key) && tracker.isFieldDirty(key))
    );
  }

  function getSnapshot(): EditorSaveSnapshot {
    const verdict = tracker.verdict();
    return buildSaveSnapshot({
      identity,
      status,
      publishedAt: livePublishedAt(),
      publishedAtDirty: stagedPublishedAt !== null,
      settingsDirty: settingsDirty(),
      title: live.title,
      slug: machine.getState().slug,
      slugIsCustom: machine.getState().mode === 'custom',
      verdict: { ...verdict, dirty: verdict.dirty || pendingSlugEdits.size > 0 },
      changedSinceLastRevision: tracker.hasChangedSinceRevision(latestRevision),
      version,
    });
  }

  // The body counts by the baseline-aware verdict, so Koenig's load-time normalization never does.
  function holdsUnsavedWork(): boolean {
    return (
      COPIED_FIELD_KEYS.some((key) => tracker.isFieldDirty(key)) ||
      tracker.verdict().reasons.some((reason) => BODY_WORK_REASONS.has(reason.code))
    );
  }

  function localRevisionDraft(): LocalRevisionDraft {
    return {
      id: identity.id,
      status,
      title: live.title,
      slug: machine.getState().slug,
      lexical: live.lexical,
      custom_excerpt: live.custom_excerpt,
      feature_image: live.feature_image,
      feature_image_alt: live.feature_image_alt,
      feature_image_caption: live.feature_image_caption,
      authors: live.authors.map(({ id }) => ({ id })),
      tags: live.tags.map(({ id, name, slug: tagSlug }) => ({ id, name, slug: tagSlug })),
    };
  }

  function withLocalRevisions(act: (writer: LocalRevisionWriter) => void): void {
    if (!localRevisions) {
      return;
    }
    try {
      act(localRevisions);
    } catch (error) {
      onError(error);
    }
  }

  // True when the draft held work and was handed to the writer.
  function keepLocalRevision(write: (writer: LocalRevisionWriter) => void): boolean {
    if (disposed || restoringRevision || status !== 'draft') {
      return false;
    }
    let kept = false;
    withLocalRevisions((writer) => {
      if (holdsUnsavedWork()) {
        write(writer);
        kept = true;
      }
    });
    return kept;
  }

  function recordLocalRevision(): void {
    keepLocalRevision((writer) => writer.record(localRevisionDraft()));
  }

  function flushLocalRevision(): boolean {
    return keepLocalRevision((writer) => writer.flush(localRevisionDraft()));
  }

  // A title commit and a load move the machine's slug without a field patch, so
  // the URL input hears about them through the session's own subscribers.
  const stopSlugNotifications = machine.subscribe(notifyChanged);

  // The post validator runs before every save: an explicit tier selection needs a
  // tier once the post exists or leaves draft, and an over-long field is not sent.
  function requestInvalid(
    request: SaveRequest<EditorSaveSnapshot>,
    projection: EditablePostPatch,
    settingsOnly: boolean,
  ): string | null {
    return (
      invalidField({
        // The canvas fields a settings save leaves for Update are checked by Update.
        title: settingsOnly ? null : request.title,
        fields: validatedFieldsOf(live),
        isNew: request.snapshot.id === null && request.target.status === 'draft',
        skip: settingsOnly ? VALIDATED_SETTINGS_FIELD_KEYS.filter(heldForUpdate) : [],
        // A status command with no time of its own carries whatever the sidebar staged.
        changedPublishTime:
          request.target.publishedAt !== publishedAt
            ? { status: request.target.status, publishedAt: request.target.publishedAt }
            : null,
        // Only an emptied list reaches the request; an untouched create is credited
        // to the current user while the payload is built.
        authors: projection.authors,
      })?.message ?? null
    );
  }

  // What an explicit save of the live document would be refused over.
  function liveInvalidField(): InvalidField | null {
    const current = livePublishedAt();
    return invalidField({
      title: live.title,
      fields: validatedFieldsOf(live),
      isNew: identity.id === null && status === 'draft',
      changedPublishTime: current !== publishedAt ? { status, publishedAt: current } : null,
      authors: tracker.isFieldDirty('authors') ? live.authors : undefined,
    });
  }

  function prepare(
    request: SaveRequest<EditorSaveSnapshot>,
  ): Promise<PrepareOutcome<PreparedSave>> {
    const id = request.snapshot.id;
    const settingsOnly = isSettingsOnly(request.command, request.snapshot);
    let projection: EditablePostPatch;
    let payload: EditorWritableData;

    if (settingsOnly) {
      // Core skips its token check for writes to fields stored beside the post, so the
      // saved canvas makes another writer's newer canvas collide and is a no-op otherwise.
      projection = { updated_at: request.snapshot.updatedAt };
      payload = {
        title: tracker.savedValue('title'),
        slug: request.slug,
        lexical: tracker.savedValue('lexical'),
        feature_image: tracker.savedValue('feature_image'),
      };
      if (heldForUpdate('custom_excerpt')) {
        payload.custom_excerpt = tracker.savedValue('custom_excerpt');
      }
      if (tracker.isFieldDirty('slug')) {
        projection.slug = request.slug;
      }
      if (stagedPublishedAt !== null) {
        payload.published_at = request.target.publishedAt;
      }
    } else {
      projection = {
        title: request.title,
        slug: request.slug,
        lexical: live.lexical,
        feature_image: live.feature_image,
        feature_image_alt: live.feature_image_alt,
        feature_image_caption: live.feature_image_caption,
        updated_at: request.snapshot.updatedAt,
      };
      payload = {
        title: request.title,
        slug: request.slug,
        lexical: projection.lexical,
        feature_image: projection.feature_image,
        feature_image_alt: projection.feature_image_alt,
        feature_image_caption: projection.feature_image_caption,
        status: request.target.status,
        published_at: request.target.publishedAt,
      };
      // The server saves a shared body. Sending this editor's copy would write
      // over what the others typed, and end the room they are in.
      if (sharedBody()) {
        delete projection.lexical;
        delete payload.lexical;
      }
    }
    // An Author's or Contributor's create is refused unless `authors` names them
    // (core/server/models/relations/authors.js). Updates never resend it.
    if (id === null && currentUserId) {
      payload.authors = [{ id: currentUserId }];
    }

    for (const key of SETTINGS_FIELD_KEYS) {
      if (tracker.isFieldDirty(key) && !(settingsOnly && heldForUpdate(key))) {
        stageSettingsField(key, live, projection, payload);
      }
    }
    if (tiersIncomplete(live)) {
      // The transport drops the unpaired pair (post-contract.ts). Kept out of the
      // submitted projection too, or the ack rebases the held visibility away.
      delete projection.visibility;
      delete payload.visibility;
      delete projection.tiers;
      delete payload.tiers;
    } else if (live.visibility === 'tiers' && ('visibility' in payload || 'tiers' in payload)) {
      // The write contract requires the pair even when only one field changed.
      // Reads include tier relations for Public and Paid posts too, so switching
      // to specific tiers can leave the relation IDs unchanged.
      projection.visibility = live.visibility;
      payload.visibility = live.visibility;
      projection.tiers = live.tiers;
      payload.tiers = identityFor('tiers', live);
    }
    if (request.target.emailOnly !== undefined) {
      payload.email_only = request.target.emailOnly;
    }

    const prepared: PreparedWrite = {
      ...request,
      projection,
      authoredFrom: { title: live.title, slug: live.slug },
      builtAtVersion: version,
      options: {
        saveRevision: request.saveRevision,
        newsletter: request.target.newsletter,
        emailSegment: request.target.emailSegment,
      },
    };
    const invalid = requestInvalid(request, projection, settingsOnly);

    if (id === null) {
      return Promise.resolve(
        preparedOrInvalid(
          { ...prepared, isCreate: true, payload: { ...payload, title: request.title } },
          invalid,
        ),
      );
    }
    if (!projection.updated_at && (requiresUpdatedAt || newerVersion !== null)) {
      // Without the token the server skips its collision check entirely and the
      // save would overwrite whatever landed in the meantime.
      return Promise.resolve({
        ok: false,
        error: requiresUpdatedAt
          ? { kind: 'unknown', message: MISSING_COLLISION_TOKEN }
          : { kind: 'conflict', message: SAVED_ELSEWHERE },
      });
    }
    return Promise.resolve(
      preparedOrInvalid(
        {
          ...prepared,
          isCreate: false,
          payload: { ...payload, id, updated_at: projection.updated_at || null },
        },
        invalid,
      ),
    );
  }

  // No abort signal: the transport owns its own controller and takes none. A
  // response arriving after disposal is dropped by the engine instead.
  async function execute(prepared: PreparedSave): Promise<SaveOutcome<EditorSaveResult>> {
    inFlightSince = prepared.builtAtVersion;
    editedInFlightAt = null;
    try {
      const saved = prepared.isCreate
        ? await transport.create(prepared.payload)
        : await transport.update(prepared.payload, prepared.options);

      if (!saved) {
        inFlightSince = null;
        releaseSavedPublishTime();
        return { ok: false, error: { kind: 'unknown', message: saveFailureMessage } };
      }

      return {
        ok: true,
        result: {
          id: saved.id,
          status: saved.status ?? 'draft',
          updatedAt: saved.updated_at ?? '',
          post: saved,
        },
      };
    } catch (error) {
      inFlightSince = null;
      releaseSavedPublishTime();
      return { ok: false, error: toSaveError(error, saveFailureMessage) };
    }
  }

  /** Whether `post` is exactly the server copy an unanswered update of this session would have left. */
  function holdsUnanswered(post: EditorRecord): boolean {
    const unanswered = engine.getUnconfirmed();
    return (
      unanswered !== null &&
      post.status === unanswered.target.status &&
      tracker.holdsWrite(unanswered.projection, projectionOf(post))
    );
  }

  // A write landed when the server holds this session's saved copy with exactly
  // that write over it; a copy anyone else touched stays theirs to collide with.
  async function confirm(prepared: PreparedSave): Promise<ConfirmOutcome<EditorSaveResult>> {
    if (prepared.isCreate) {
      return { ok: true, result: null };
    }
    let post: EditorRecord | undefined;
    try {
      post = await transport.read(prepared.payload.id);
    } catch (error) {
      return { ok: false, error: toSaveError(error, saveFailureMessage) };
    }
    if (
      !post ||
      !isLaterToken(post.updated_at ?? null, identity.updatedAt) ||
      post.status !== prepared.target.status ||
      !tracker.holdsWrite(prepared.projection, projectionOf(post))
    ) {
      return { ok: true, result: null };
    }
    return {
      ok: true,
      result: { id: post.id, status: post.status, updatedAt: post.updated_at ?? '', post },
    };
  }

  function reconcile(prepared: PreparedSave, result: EditorSaveResult): void {
    // A settings save carries no title, and the slug only once the writer moved
    // it; the answer settles only what the request carried.
    const submitted: Partial<AuthoredFields> = {};
    for (const key of AUTHORED_KEYS) {
      if (prepared.projection[key] !== undefined) {
        submitted[key] = prepared.projection[key];
      }
    }
    adoptWhereUnchanged(prepared.authoredFrom, submitted);

    // A matching refetch can make an unsubmitted edit look saved. Preserve
    // those edits through the rebase, whose fallback base is the latest saved
    // copy. Submitted fields already have a stable base in the request.
    const unsubmittedEdits: EditablePostPatch = Object.fromEntries(
      ADOPTED_KEYS.filter(
        (key) =>
          prepared.projection[key] === undefined &&
          (writerEdits.get(key) ?? 0) > prepared.builtAtVersion,
      ).map((key) => [key, live[key]]),
    );
    // A pair left out of the write was never acknowledged; its empty tier list
    // equals a new post's saved one, so the rebase would take the server's relations.
    if (prepared.projection.visibility === undefined && tiersIncomplete(live)) {
      unsubmittedEdits.visibility = live.visibility;
      unsubmittedEdits.tiers = live.tiers;
    }
    const acknowledged = projectionOf(result.post);
    const answered: AuthoredFields = { title: acknowledged.title, slug: acknowledged.slug };
    tracker.saveAcknowledged(result.id, prepared.projection, acknowledged);
    tracker.setLive(result.id, unsubmittedEdits);
    adoptWhereUnchanged(submitted, answered);
    // The tracker now holds the retained edits as well as the rebase, so its
    // compare can decide adoption after the request's window closes.
    inFlightSince = null;
    // What is unsaved now is only what was typed while this save was out, unless it left the
    // canvas for Update, as a settings save on a post that is not a draft does.
    if ('lexical' in prepared.projection) {
      unsavedSince = editedInFlightAt;
    }
    adoptFields(acknowledged, isAdoptable);
    machine.saveAcknowledged({ ...answered, ...submitted }, answered);

    const created = identity.id === null;
    identity = { id: result.id, updatedAt: result.updatedAt };
    requiresUpdatedAt = true;
    status = result.status;
    publishedAt = result.post.published_at ?? null;
    if (publishedAtEditedAt <= prepared.builtAtVersion) {
      stagedPublishedAt = null;
    }
    releaseSavedPublishTime();
    latestRevision = latestRevisionOf(result.post);
    live = { ...live, updated_at: result.updatedAt };

    if (created) {
      withLocalRevisions((writer) => writer.created());
      onIdAcquired(result.id);
    }
    // The save has landed whatever the caller does with its answer.
    try {
      onSaveAcknowledged?.(result.post);
    } catch (error) {
      onError(error);
    }
    // A waiting copy is stale once nothing is unsaved or the post left draft; a new
    // post's unsaved work is written again under the id it now has.
    withLocalRevisions((writer) => {
      if (status !== 'draft' || !holdsUnsavedWork()) {
        writer.discard();
      } else if (created) {
        writer.flush(localRevisionDraft());
      }
    });
    notifyChanged();
  }

  const engine = createSaveEngine<EditorSaveSnapshot, PreparedSave, EditorSaveResult>({
    getSnapshot,
    slug: slug.port,
    prepare,
    execute,
    reconcile,
    confirm,
    autosaveDebounceMs,
    onStateChange: (next) => {
      if (next.kind === 'error' || next.kind === 'conflict') {
        tracker.markSaveError();
      } else if (refusedSettings && next.kind === 'idle') {
        // The engine only goes from a settings error to idle once those settings are back to saved.
        tracker.clearSaveError();
      }
      refusedSettings = next.kind === 'error' && next.intent === 'settings';
      if (STUCK_ENGINE_STATES.has(next.kind)) {
        const heldConflict = next.kind === 'conflict' ? next.error : null;
        if (heldConflict === null) {
          flushedConflictError = null;
          flushLocalRevision();
        } else if (heldConflict !== flushedConflictError && flushLocalRevision()) {
          flushedConflictError = heldConflict;
        }
      }
      // A save error also moves dirtiness without going through a field patch.
      notifyChanged();
    },
    onListenerError: onError,
    onSaveFailed: (failure) => onSaveFailed?.({ ...failure, postId: identity.id, status }),
  });

  // Seed the external-store snapshot before the session is handed to React.
  notifyChanged();

  // Every commit enters the engine; it owns eligibility and pending work.
  function commitField(): void {
    void engine.dispatch('field');
  }

  function commitSettings(): void {
    void engine.dispatch('settings');
    // The attempt can release a warning without moving the engine's state.
    notifyChanged();
  }

  // An `unchanged` proposal means the machine kept the slug it already had. A
  // rejected or blank generator answer lost the writer's edit, so it reports.
  async function editSlug(input: string): Promise<SlugEditOutcome> {
    if (disposed) {
      return 'unchanged';
    }
    const edit = Symbol();
    pendingSlugEdits.add(edit);
    // An edit from here on, though the slug lands only with the generator's answer.
    edited();
    // Register the request before notifying listeners that may save or leave.
    const submission = slug.editSlug(input);
    notifyChanged();
    try {
      const proposal = await submission;
      if (disposed || !pendingSlugEdits.has(edit)) {
        return 'unchanged';
      }
      if (proposal.source === 'unchanged') {
        if (proposal.reason === 'error') {
          onError(proposal.error);
          return 'failed';
        }
        if (proposal.reason === 'empty-result') {
          return 'failed';
        }
        return 'unchanged';
      }
      patchLive({ slug: proposal.slug });
      commitSettings();
      return 'applied';
    } finally {
      pendingSlugEdits.delete(edit);
      if (!disposed) {
        notifyChanged();
      }
    }
  }

  return {
    getState: () => engine.getState(),
    getView: () => view,
    subscribe: (listener) => {
      changeListeners.add(listener);
      return () => {
        changeListeners.delete(listener);
      };
    },
    getSaveSnapshot: getSnapshot,
    isDirty: () => getSnapshot().isDirty,
    hasUnsavedContent: () =>
      stagedPublishedAt !== null ||
      pendingSlugEdits.size > 0 ||
      tracker.verdict().reasons.some((reason) => reason.code !== 'POST_HAS_ERROR'),

    documentEpoch: () => epoch,
    // A blank title persists as the default, so the live projection carries it
    // even while the input stays empty.
    patchTitle: (title, from) => {
      if (superseded(from)) {
        return false;
      }
      patchLive({ title: title.trim() ? title : DEFAULT_TITLE });
      return true;
    },
    patchExcerpt: (excerpt, from) => {
      if (superseded(from)) {
        return false;
      }
      excerptOnCanvas = true;
      patchLive({ custom_excerpt: excerpt === '' ? null : excerpt });
      return true;
    },
    patchFeatureImage: (patch, from) => {
      if (superseded(from)) {
        return false;
      }
      patchLive(patch);
      return true;
    },

    patchFields: (patch) => {
      if ('custom_excerpt' in patch) {
        excerptOnCanvas = false;
      }
      patchLive(patch);
    },
    getFields: () => live,

    commitField,
    saveField: () => engine.dispatch('field'),
    commitSettings,
    getSlug: () => machine.getState().slug,
    editSlug,

    // Staged rather than patched: the engine reads the publish time off the
    // snapshot, so a status command's own target still wins over this.
    editPublishedAt: (next) => {
      if (sameMinute(next, livePublishedAt())) {
        return;
      }
      // The saved seconds are kept when the chosen minute is the one already
      // saved. An undo still needs its value until an older save has settled.
      stagedPublishedAt = sameMinute(next, publishedAt) ? publishedAt : zeroMilliseconds(next);
      edited();
      publishedAtEditedAt = version;
      releaseSavedPublishTime();
      notifyChanged();
    },
    getPublishedAt: livePublishedAt,
    patchLexical: (lexical, from) => {
      if (restoringRevision && from === epoch) {
        bodyDuringRestore = JSON.stringify(lexical);
      }
      if (superseded(from)) {
        return false;
      }
      patchLive({ lexical: JSON.stringify(lexical) });
      return true;
    },

    restoreRevision: async (restored) => {
      if (disposed || restored.lexical === null || engine.getState().kind === 'reauth-pending') {
        return false;
      }
      // A blank title persists as the default, the same as one the writer types.
      const revision: RestoredRevision = {
        ...restored,
        title: restored.title.trim() ? restored.title : DEFAULT_TITLE,
      };
      // The revision replaces whatever copy was waiting, so the unsaved draft is kept first.
      flushLocalRevision();
      const previous: RestoredRevision = {
        lexical: live.lexical,
        title: live.title,
        custom_excerpt: live.custom_excerpt,
        feature_image: live.feature_image,
        feature_image_alt: live.feature_image_alt,
        feature_image_caption: live.feature_image_caption,
      };

      restoringRevision = true;
      try {
        patchLive(revision);
        // The slug stops following a title the writer did not type, so a restore
        // leaves the URL alone.
        slug.titleReplaced(revision.title);

        const completion = await engine.dispatch('explicit');
        if (completion.kind !== 'saved') {
          // The editor surface never adopted the revision, so nothing may keep it.
          patchLive(
            bodyDuringRestore === null ? previous : { ...previous, lexical: bodyDuringRestore },
          );
          slug.titleReplaced(previous.title);
          return false;
        }
        tracker.revisionRestored(identity.id, revision);
        // The surface re-seeds from the revision.
        epoch += 1;
        notifyChanged();
        return true;
      } finally {
        restoringRevision = false;
        bodyDuringRestore = null;
      }
    },

    setBaseline: (lexical, from) => {
      if (superseded(from)) {
        return false;
      }
      tracker.setBaseline(identity.id, lexical);
      notifyChanged();
      recordLocalRevision();
      return true;
    },
    baselineFailed: (from) => {
      if (superseded(from)) {
        return false;
      }
      tracker.baselineFailed(identity.id);
      notifyChanged();
      recordLocalRevision();
      return true;
    },

    // Only a draft's title drives the slug; a published URL must not move.
    commitTitle: (title, from) => {
      if (superseded(from)) {
        return false;
      }
      if (status === 'draft') {
        slug.commitTitle(title);
      }
      return true;
    },
    dispatchAutosave: () => void engine.dispatch('autosave'),
    dispatchExplicit: () => engine.dispatch('explicit'),
    // An explicit retry would also send the canvas edits a settings save left for Update.
    retrySave: () => {
      const state = engine.getState();
      return state.kind === 'error' && state.intent === 'settings' && status !== 'draft'
        ? engine.dispatch('settings', { retry: true })
        : engine.dispatch('explicit');
    },
    invalidField: liveInvalidField,
    dispatchPublish: (options) => engine.dispatch('publish', options),
    dispatchSchedule: (options) => engine.dispatch('schedule', options),
    dispatchRevert: () => engine.dispatch('revert'),
    getLiveLexical: () => live.lexical,
    getLiveTitle: () => live.title,

    adoptVersion: (updatedAt) => {
      if (disposed || identity.id === null || !isLaterToken(updatedAt, identity.updatedAt)) {
        return;
      }
      identity = { id: identity.id, updatedAt };
      live = { ...live, updated_at: updatedAt };
      notifyChanged();
    },

    recordRefetched: (next) => {
      if (disposed || identity.id !== next.id) {
        return false;
      }
      // Another version's content is not in this document: holding its token
      // would let the next save overwrite it instead of colliding.
      if (!isHeldToken(next.updated_at, identity.updatedAt)) {
        const token = next.updated_at ?? null;
        if (isLaterToken(token, identity.updatedAt) && !isLaterToken(newerVersion, token)) {
          newerVersion = token;
          notifyChanged();
        }
        return false;
      }
      // Decide against the old saved copy before the refetch replaces it.
      const adoptable = new Set(ADOPTED_KEYS.filter(isAdoptable));
      // People sharing a body save the title one after another, each through the
      // posts API. A title this writer has not changed takes the one the others
      // saved; left as it was it would count as this writer's edit and be saved
      // back over theirs.
      const takesTitle = sharedBody() && !tracker.isFieldDirty('title');
      const projection = projectionOf(next);
      tracker.setSaved(next.id, projection);
      adoptFields(projection, (key) => adoptable.has(key));
      if (takesTitle && live.title !== projection.title) {
        live = { ...live, title: projection.title };
        tracker.setLive(identity.id, { title: projection.title });
      }
      status = next.status ?? status;
      publishedAt = next.published_at ?? null;
      releaseSavedPublishTime();
      latestRevision = latestRevisionOf(next);
      notifyChanged();
      return true;
    },

    isBehind: (next) =>
      !disposed &&
      inFlightSince === null &&
      identity.id === next.id &&
      isLaterToken(next.updated_at ?? null, identity.updatedAt) &&
      !holdsUnanswered(next),

    // A document boundary, not a refetch: the tracker reloads, so the baseline
    // the hidden instance reported for the old document is discarded with it.
    recordReloaded: (next, options) => {
      // The read outlives a session the writer navigated away from.
      const updatedAt = next.updated_at ?? '';
      if (
        disposed ||
        identity.id !== next.id ||
        !isCollisionToken(updatedAt) ||
        isOlderToken(updatedAt, identity.updatedAt)
      ) {
        return false;
      }
      if (
        !engine.contentReloaded(
          updatedAt,
          () => {
            identity = { id: next.id, updatedAt };
            status = next.status ?? 'draft';
            publishedAt = next.published_at ?? null;
            latestRevision = latestRevisionOf(next);
            live = projectionOf(next);
            stagedPublishedAt = null;
            publishedAtEditedAt = 0;
            pendingSlugEdits.clear();
            writerEdits.clear();
            inFlightSince = null;
            version += 1;
            tracker.load(identity.id, live);
            slug.reset();
            epoch += 1;
            // The machine may notify subscribers, so the document boundary must be
            // complete first and no later mutation may overwrite a subscriber edit.
            machine.loaded({ slug: live.slug, title: live.title });
          },
          options,
        )
      ) {
        return false;
      }
      notifyChanged();
      return true;
    },

    reauthSucceeded: () => engine.reauthSucceeded(),
    reauthAbandoned: () => engine.reauthAbandoned(),
    leaveRequested: async () => {
      const decision = await engine.leaveRequested();
      if (decision === 'confirm' && !disposed) {
        try {
          onLeaveConfirmed?.({
            postId: identity.id,
            status,
            engineState: engine.getState().kind,
            reasons: tracker.verdict().reasons.map((reason) => reason.code),
            dirtyFields: tracker.dirtyFields(),
            bodyDiff: tracker.bodyDivergence(),
          });
        } catch (error) {
          onError(error);
        }
      }
      return decision;
    },

    flushLocalRevision,
    unsavedFor: () => (unsavedSince === null ? null : Date.now() - unsavedSince),

    dispose: () => {
      if (disposed) {
        return;
      }
      // Whatever still holds unsaved work leaves a copy behind before the engine drops it.
      flushLocalRevision();
      withLocalRevisions((writer) => writer.discard());
      // A draft leaving with a title but a slug still derived from the default title.
      if (
        status === 'draft' &&
        live.slug.includes('untitled') &&
        live.title.trim() &&
        live.title !== DEFAULT_TITLE
      ) {
        onError(new Error('Draft post has title set with untitled slug'), {
          extra: { slug: live.slug, title: live.title },
        });
      }
      disposed = true;
      pendingSlugEdits.clear();
      stopSlugNotifications();
      slug.reset();
      engine.dispose();
      tracker.dispose();
      changeListeners.clear();
    },
  };
}
