import type { PostStatus } from '@tryghost/admin-x-framework/api/posts';

export type { PostStatus };

export const AUTOSAVE_DEBOUNCE_MS = 3000;
export const TIMED_SAVE_INTERVAL_MS = 60000;
/** Title the API stores for a blank editor title. */
export const DEFAULT_TITLE = '(Untitled)';

export type SaveIntent =
  | 'autosave'
  | 'timed'
  | 'field'
  | 'settings'
  | 'explicit'
  | 'leave'
  | 'publish'
  | 'schedule'
  | 'revert';

export interface ReloadOptions {
  /** The server's copy may replace unsaved work: the writer confirmed it, or the lease lost a race for it. */
  discardUnsaved?: boolean;
  /** The edit version the replacement was read at: unsaved work edited since is kept, confirmed or not. */
  readAtVersion?: number;
}

/** `timed` is engine-internal: an autosave dispatch arms the 60s cycle. */
export type DispatchIntent = Exclude<SaveIntent, 'timed'>;

/** The only intents that may change a post's status. */
export type StatusIntent = 'publish' | 'schedule' | 'revert';

// Coalescing ladder: the higher number wins the pending slot.
const PRIORITY: Record<SaveIntent, number> = {
  autosave: 0,
  timed: 1,
  field: 2,
  settings: 3,
  leave: 4,
  explicit: 5,
  publish: 6,
  schedule: 6,
  revert: 6,
};

export function isBackgroundIntent(intent: SaveIntent): boolean {
  return intent === 'autosave' || intent === 'timed' || intent === 'field' || intent === 'settings';
}

/** Background saves only a draft runs; any other status keeps their content for Update. */
function isDraftOnlyIntent(intent: SaveIntent): boolean {
  return intent === 'autosave' || intent === 'timed' || intent === 'field';
}

export function isStatusIntent(intent: SaveIntent): intent is StatusIntent {
  return intent === 'publish' || intent === 'schedule' || intent === 'revert';
}

/** A settings save on a post that is not a draft carries the changed settings alone. */
export function isSettingsOnly(
  command: Pick<SaveCommand, 'kind'>,
  snapshot: Pick<SaveSnapshot, 'status'>,
): boolean {
  return command.kind === 'settings' && snapshot.status !== 'draft';
}

export interface SaveTarget {
  status: PostStatus;
  /** ISO 8601 with zeroed milliseconds, or null */
  publishedAt: string | null;
  emailOnly?: boolean;
  newsletter?: string;
  emailSegment?: string;
}

export interface PublishOptions {
  /** Omitted keeps the post's current publish time; null clears it. */
  publishedAt?: string | null;
  emailOnly?: boolean;
  newsletter?: string;
  emailSegment?: string;
}

export interface ScheduleOptions extends PublishOptions {
  publishedAt: string;
}

export interface SettingsSaveOptions {
  /** The writer asked again, so a version the server refused is sent once more. */
  retry?: boolean;
}

/** Captured at dispatch and never re-derived from a later snapshot. */
export interface SaveCommand {
  readonly kind: SaveIntent;
  /** Present only for status intents; email extras ride on exactly this command's request. */
  readonly target?: Readonly<SaveTarget>;
  /** ORed across coalesced work: a rider that needs a revision makes the carrying save request one. */
  readonly requiresRevision: boolean;
  /** The target changed the status when captured; re-auth falls back to this when the snapshot is unreadable. */
  readonly requiresReconfirmation: boolean;
  /** A writer's retry of a settings save, which suppression does not hold back. */
  readonly retry?: boolean;
}

/** A persisted post carries the server's updated_at for the collision check, empty while the server holds none. */
export type PersistedIdentity = { id: string; updatedAt: string } | { id: null; updatedAt: null };

export type SaveSnapshot = PersistedIdentity & {
  status: PostStatus;
  /** ISO 8601 or null */
  publishedAt: string | null;
  title: string;
  /** Empty until generated */
  slug: string;
  isDirty: boolean;
  /** Whether what a settings-only save carries differs from the saved copy. */
  settingsDirty: boolean;
  changedSinceLastRevision: boolean;
  /** Monotonic local edit counter; validation/host-limit suppression lifts once it moves. */
  version: number;
};

/** Handed unchanged from prepare through reconcile; the engine never mutates it. */
export interface SaveRequest<S extends SaveSnapshot = SaveSnapshot> {
  readonly command: SaveCommand;
  /** The complete post as read at execution time, after pending slug work settled. */
  readonly snapshot: S;
  /** `(Untitled)` substituted for a blank title */
  readonly title: string;
  /** The slug port's generated proposal, else the slug current after slug work settled */
  readonly slug: string;
  readonly target: Readonly<SaveTarget>;
  readonly saveRevision: boolean;
}

/** The acknowledged identity; a create exposes the id the caller adopts. */
export interface SaveResult {
  id: string;
  status: PostStatus;
  updatedAt: string;
}

export type SaveErrorKind =
  | 'session-invalid'
  | 'not-found'
  | 'forbidden'
  | 'conflict'
  | 'host-limit'
  | 'transport'
  | 'validation'
  | 'unknown';

export interface SaveError {
  kind: SaveErrorKind;
  message: string;
  cause?: unknown;
}

export type SaveOutcome<R extends SaveResult = SaveResult> =
  | { ok: true; result: R }
  | { ok: false; error: SaveError };

/** Local validation holds background work; other failures use the normal error handling. */
export type PrepareOutcome<P> = { ok: true; prepared: P } | { ok: false; error: SaveError };

/** The acknowledgement of a write the server holds, or null when it does not hold it. */
export type ConfirmOutcome<R extends SaveResult = SaveResult> =
  | { ok: true; result: R | null }
  | { ok: false; error: SaveError };

/** A request that settled as `failed`, once per request. */
export interface SaveFailure {
  readonly command: SaveCommand;
  readonly error: SaveError;
  /** Whether the post carried a server id when the request ran. */
  readonly persisted: boolean;
  /** Milliseconds `execute` took before failing; null when the request never reached it. */
  readonly durationMs: number | null;
}

/** Unsaved content is independent of the commands currently allowed to execute. */
export interface PendingSave {
  blockedBy: SaveError | null;
}

export type DropReason = 'not-draft' | 'clean' | 'suppressed' | 'conflict' | 'halted' | 'disposed';

export type SaveCompletion =
  | { kind: 'saved'; result: SaveResult; executedAs: SaveIntent }
  | { kind: 'failed'; error: SaveError; executedAs: SaveIntent }
  | { kind: 'dropped'; reason: DropReason }
  /** Content stays pending; this background attempt has no runnable command. */
  | { kind: 'blocked'; error: SaveError }
  /** A later status command replaced this one before it ran; riders stayed with the winner. */
  | { kind: 'superseded'; by: SaveIntent }
  /** The command would change the status and re-auth interrupted it; the publish flow must re-confirm. */
  | { kind: 'needs-retry' };

export type SaveEngineState =
  | { kind: 'idle' }
  | { kind: 'debouncing' }
  | { kind: 'preparing'; intent: SaveIntent; pending?: SaveIntent }
  | { kind: 'saving'; intent: SaveIntent }
  | { kind: 'pending-coalesced'; intent: SaveIntent; pending: SaveIntent }
  | { kind: 'reauth-pending'; intent: SaveIntent }
  | { kind: 'error'; intent: SaveIntent; error: SaveError }
  /** The server rejected a stale updated_at; automatic saves halt until the baseline changes. */
  | { kind: 'conflict'; intent: SaveIntent; error: SaveError }
  /** No later save runs: the post was deleted elsewhere, or the writer may no longer edit it. */
  | { kind: 'halted'; error: SaveError }
  | { kind: 'crashed' }
  | { kind: 'disposed' };

export type LeaveDecision = 'proceed' | 'confirm';

/** A fresh generation, or `unchanged` when the slug port keeps the current slug (custom, same title, frozen). */
export interface SlugProposal {
  slug: string;
  source: 'generated' | 'unchanged';
}

export interface SlugPort {
  /** Must resolve once the latest manual slug submission has settled, not when an in-progress flag drops before a deferred submission starts. */
  settled: () => Promise<void>;
  /** Asked for every draft save and whenever the post has no slug; `postId` excludes the post from dedup. */
  fromTitle: (title: string, postId: string | null, signal: AbortSignal) => Promise<SlugProposal>;
}

/** `P` is a plain structural superset of the request (no brand); `R` of the acknowledged result. */
export interface SaveEnginePorts<
  S extends SaveSnapshot = SaveSnapshot,
  P extends SaveRequest<S> = SaveRequest<S>,
  R extends SaveResult = SaveResult,
> {
  getSnapshot: () => S;
  slug: SlugPort;
  /** Builds and validates the candidate; runs inside the single-flight unit, before any IO.
   * A typed failure skips execute; a rejected promise is treated as an `unknown` error. */
  prepare: (request: SaveRequest<S>, signal: AbortSignal) => Promise<PrepareOutcome<P>>;
  /** IO only. A rejected promise is treated as an `unknown` error. */
  execute: (prepared: P, signal: AbortSignal) => Promise<SaveOutcome<R>>;
  /** Awaited before the pending slot drains. Must not throw: adopt the acknowledged id/status/updated_at before any work that can fail. */
  reconcile: (prepared: P, result: R) => Promise<void> | void;
  /** Reads back a request whose failure leaves open whether it committed; runs before the next request's prepare.
   * A landed write is reconciled as if its answer had arrived; a typed failure fails that next request. */
  confirm?: (prepared: P, signal: AbortSignal) => Promise<ConfirmOutcome<R>>;
  /** The autosave debounce in milliseconds, read at each restart; defaults to `AUTOSAVE_DEBOUNCE_MS`. */
  autosaveDebounceMs?: () => number | undefined;
  /** The server is known to hold a later version than this copy: background and leave saves wait, as after a collision. */
  behind?: () => boolean;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
  onStateChange?: (state: SaveEngineState) => void;
  /** A throwing state callback or subscriber is reported here instead of interrupting the save. */
  onListenerError?: (error: unknown) => void;
  /** Called after a failed request has settled; a throw is reported like a listener's. */
  onSaveFailed?: (failure: SaveFailure) => void;
}

export interface SaveEngine<P = unknown> {
  dispatch(kind: 'schedule', options: ScheduleOptions): Promise<SaveCompletion>;
  dispatch(kind: 'publish', options?: PublishOptions): Promise<SaveCompletion>;
  dispatch(kind: 'settings', options?: SettingsSaveOptions): Promise<SaveCompletion>;
  dispatch(
    kind: Exclude<DispatchIntent, 'publish' | 'schedule' | 'settings'>,
  ): Promise<SaveCompletion>;
  getState(): SaveEngineState;
  getPendingSave(): PendingSave | null;
  /** An update whose answer was lost and may have landed, until the next save reads it back. */
  getUnconfirmed(): P | null;
  subscribe(listener: (state: SaveEngineState) => void): () => void;
  reauthSucceeded(): void;
  reauthAbandoned(): void;
  /** Validates recovery, calls the synchronous non-throwing adoption, then notifies subscribers. */
  contentReloaded(updatedAt?: string, adopt?: () => void, options?: ReloadOptions): boolean;
  leaveRequested(): Promise<LeaveDecision>;
  /** Also aborts the in-flight signal; a response arriving afterwards is never reconciled. */
  dispose(): void;
}

export type TargetSource = Pick<SaveSnapshot, 'status' | 'publishedAt'>;

export function zeroMilliseconds(iso: string | null): string | null {
  if (iso === null) {
    return null;
  }
  const time = Date.parse(iso);
  if (Number.isNaN(time)) {
    return iso;
  }
  return new Date(time - (time % 1000)).toISOString();
}

function withEmail(target: SaveTarget, options: PublishOptions): SaveTarget {
  if (options.emailOnly !== undefined) {
    target.emailOnly = options.emailOnly;
  }
  if (options.newsletter !== undefined) {
    target.newsletter = options.newsletter;
  }
  if (options.emailSegment !== undefined) {
    target.emailSegment = options.emailSegment;
  }
  return target;
}

/** Transition-derived target for a status intent, from the source the command was captured against. */
export function deriveTarget(
  kind: StatusIntent,
  source: TargetSource,
  options: PublishOptions = {},
): SaveTarget {
  switch (kind) {
    case 'publish':
      return withEmail(
        {
          status: 'published',
          publishedAt: zeroMilliseconds(
            options.publishedAt === undefined ? source.publishedAt : options.publishedAt,
          ),
        },
        options,
      );
    case 'schedule':
      return withEmail(
        { status: 'scheduled', publishedAt: zeroMilliseconds(options.publishedAt ?? null) },
        options,
      );
    case 'revert':
      // Unscheduling clears the publish time; unpublishing keeps it as history.
      return {
        status: 'draft',
        publishedAt: source.status === 'scheduled' ? null : zeroMilliseconds(source.publishedAt),
        emailOnly: false,
      };
  }
}

/** Draft-only intents pin draft; settings, explicit and leave preserve the status; status intents carry their own target. */
export function resolveTarget(command: SaveCommand, snapshot: TargetSource): Readonly<SaveTarget> {
  if (command.target) {
    return command.target;
  }
  return {
    status: isDraftOnlyIntent(command.kind) ? 'draft' : snapshot.status,
    publishedAt: zeroMilliseconds(snapshot.publishedAt),
  };
}

function changesStatus(command: SaveCommand, snapshot: TargetSource): boolean {
  return resolveTarget(command, snapshot).status !== snapshot.status;
}

interface Waiter {
  command: SaveCommand;
  resolve: (completion: SaveCompletion) => void;
}

interface Slot {
  command: SaveCommand;
  waiters: Waiter[];
}

interface Timer {
  handle: unknown;
  waiters: Waiter[];
}

interface Frozen {
  slot: Slot;
  error: SaveError;
  persisted: boolean;
  durationMs: number | null;
}

const AUTOSAVE: SaveCommand = {
  kind: 'autosave',
  requiresRevision: false,
  requiresReconfirmation: false,
};
const TIMED: SaveCommand = {
  kind: 'timed',
  requiresRevision: false,
  requiresReconfirmation: false,
};

function dropped(reason: DropReason): SaveCompletion {
  return { kind: 'dropped', reason };
}

function failed(error: SaveError, executedAs: SaveIntent): SaveCompletion {
  return { kind: 'failed', error, executedAs };
}

function settle(waiters: Waiter[], completion: SaveCompletion): void {
  for (const waiter of waiters) {
    waiter.resolve(completion);
  }
}

function withRevision(command: SaveCommand, waiters: Waiter[]): SaveCommand {
  const requiresRevision =
    command.requiresRevision || waiters.some((waiter) => waiter.command.requiresRevision);
  return requiresRevision === command.requiresRevision ? command : { ...command, requiresRevision };
}

function toSaveError(cause: unknown): SaveError {
  const message = cause instanceof Error ? cause.message : 'Save failed';
  return { kind: 'unknown', message, cause };
}

export function isCollisionToken(value: string | null | undefined): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}

function sameState(a: SaveEngineState, b: SaveEngineState): boolean {
  if (a.kind !== b.kind) {
    return false;
  }
  const left = a as Partial<Record<'intent' | 'pending' | 'error', unknown>>;
  const right = b as Partial<Record<'intent' | 'pending' | 'error', unknown>>;
  return (
    left.intent === right.intent && left.pending === right.pending && left.error === right.error
  );
}

function rethrowAsync(error: unknown): void {
  queueMicrotask(() => {
    throw error;
  });
}

export function createSaveEngine<
  S extends SaveSnapshot = SaveSnapshot,
  P extends SaveRequest<S> = SaveRequest<S>,
  R extends SaveResult = SaveResult,
>(ports: SaveEnginePorts<S, P, R>): SaveEngine<P> {
  const autosaveDebounceMs = (): number => ports.autosaveDebounceMs?.() ?? AUTOSAVE_DEBOUNCE_MS;
  const schedule = ports.setTimeout ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
  const cancel = ports.clearTimeout ?? ((handle) => globalThis.clearTimeout(handle as number));
  const reportListenerError = ports.onListenerError ?? rethrowAsync;
  const listeners = new Set<(state: SaveEngineState) => void>();
  const transitionWatchers = new Set<() => void>();

  let state: SaveEngineState = { kind: 'idle' };
  let inFlight: { slot: Slot; submittedVersion: number | null } | null = null;
  let inFlightAbort: AbortController | null = null;
  let pending: Slot | null = null;
  // Set while re-authentication is pending: the failed slot freezes the queue until reauth resolves.
  let frozen: Frozen | null = null;
  let debounce: Timer | null = null;
  let timedCycle: Timer | null = null;
  // The version controls automatic retries; local validation lasts until preparation passes or a clean attempt.
  let hold: {
    version: number;
    source: 'local-validation' | 'server';
    error: SaveError;
    /** Raised by a settings-only attempt, so a settings attempt with nothing to carry releases it. */
    settingsOnly?: boolean;
  } | null = null;
  // A failed retry cannot prove a rejected collision token safe.
  let conflict: { updatedAt: string | null; error: SaveError; intent: SaveIntent } | null = null;
  // An update that reached the server and failed without a refusal; it may still have committed.
  let unconfirmed: P | null = null;
  // Set while a reload's adoption runs: a clean post would otherwise accept a nested reload.
  let adopting = false;
  let leaveInProgress: Promise<LeaveDecision> | null = null;
  let disposed = false;

  function getPendingSave(): PendingSave | null {
    if (disposed) {
      return null;
    }
    const snapshot = ports.getSnapshot();
    if (!snapshot.isDirty) {
      return null;
    }
    const blockedBy =
      frozen?.error ??
      (isStale(snapshot) ? conflict?.error : null) ??
      (hold?.source === 'local-validation' ? hold.error : null) ??
      (state.kind === 'error' ? state.error : null);
    return { blockedBy };
  }

  function setState(next: SaveEngineState): void {
    if (sameState(state, next)) {
      return;
    }
    state = next;
    for (const listener of [ports.onStateChange, ...listeners]) {
      // A nested transition already notified everyone with the newer state.
      if (state !== next) {
        break;
      }
      try {
        listener?.(next);
      } catch (error) {
        reportListenerError(error);
      }
    }
    for (const watcher of [...transitionWatchers]) {
      watcher();
    }
  }

  function isTerminal(): boolean {
    return state.kind === 'halted' || state.kind === 'crashed';
  }

  // Errors persist until a save actually starts; timers arming or dropping do not clear them.
  function deriveState({ keepHalt = true } = {}): SaveEngineState {
    if (frozen || isTerminal() || disposed) {
      return state;
    }
    if (inFlight) {
      if (inFlight.submittedVersion === null) {
        return {
          kind: 'preparing',
          intent: inFlight.slot.command.kind,
          ...(pending ? { pending: pending.command.kind } : {}),
        };
      }
      return pending
        ? {
            kind: 'pending-coalesced',
            intent: inFlight.slot.command.kind,
            pending: pending.command.kind,
          }
        : { kind: 'saving', intent: inFlight.slot.command.kind };
    }
    if (conflict) {
      return { kind: 'conflict', intent: conflict.intent, error: conflict.error };
    }
    if (keepHalt && state.kind === 'error') {
      return state;
    }
    if (debounce || timedCycle) {
      return { kind: 'debouncing' };
    }
    return { kind: 'idle' };
  }

  function isSuppressed(snapshot: S): boolean {
    return hold !== null && snapshot.version === hold.version;
  }

  function isStale(snapshot: S): boolean {
    return conflict !== null && snapshot.updatedAt === conflict.updatedAt;
  }

  function wouldCollide(snapshot: S): boolean {
    return isStale(snapshot) || ports.behind?.() === true;
  }

  function backgroundDropReason(command: SaveCommand, snapshot: S): DropReason | null {
    if (isDraftOnlyIntent(command.kind) && snapshot.status !== 'draft') {
      return 'not-draft';
    }
    if (!command.retry && isSuppressed(snapshot)) {
      return 'suppressed';
    }
    if (wouldCollide(snapshot)) {
      return 'conflict';
    }
    return null;
  }

  // Any save start cancels both timers; their waiters chain into the save that supersedes them.
  function clearTimers(into: Waiter[]): void {
    for (const timer of [debounce, timedCycle]) {
      if (timer) {
        cancel(timer.handle);
        into.push(...timer.waiters);
      }
    }
    debounce = null;
    timedCycle = null;
  }

  function restartDebounce(waiter?: Waiter): void {
    const waiters = debounce ? debounce.waiters : [];
    if (debounce) {
      cancel(debounce.handle);
    }
    if (waiter) {
      waiters.push(waiter);
    }
    const handle = schedule(() => {
      debounce = null;
      enqueue(AUTOSAVE, waiters);
    }, autosaveDebounceMs());
    debounce = { handle, waiters };
    setState(deriveState());
  }

  function armTimedCycle(): void {
    if (timedCycle) {
      return;
    }
    const waiters: Waiter[] = [];
    const handle = schedule(() => {
      timedCycle = null;
      enqueue(TIMED, waiters);
    }, TIMED_SAVE_INTERVAL_MS);
    timedCycle = { handle, waiters };
    setState(deriveState());
  }

  // Higher priority wins and carries the riders; a later status command supersedes only the earlier one.
  function coalesce(command: SaveCommand, waiters: Waiter[]): void {
    if (!pending) {
      pending = { command: withRevision(command, waiters), waiters };
      return;
    }
    let winner = pending.command;
    if (isStatusIntent(command.kind) && isStatusIntent(pending.command.kind)) {
      const superseded = pending.waiters.filter((waiter) => isStatusIntent(waiter.command.kind));
      pending.waiters = pending.waiters.filter((waiter) => !isStatusIntent(waiter.command.kind));
      settle(superseded, { kind: 'superseded', by: command.kind });
      winner = command;
    } else if (PRIORITY[command.kind] > PRIORITY[pending.command.kind]) {
      winner = command;
    }
    pending.waiters.push(...waiters);
    pending.command = withRevision(winner, pending.waiters);
  }

  function enqueue(command: SaveCommand, waiters: Waiter[]): void {
    if (inFlight || frozen) {
      coalesce(command, waiters);
      setState(deriveState());
      return;
    }
    void run({ command, waiters });
  }

  function drain(): void {
    if (inFlight) {
      return;
    }
    const next = pending;
    pending = null;
    if (next) {
      void run(next);
    } else {
      setState(deriveState());
    }
  }

  function failureState(intent: SaveIntent, error: SaveError): SaveEngineState {
    return conflict
      ? { kind: 'conflict', intent: conflict.intent, error: conflict.error }
      : { kind: 'error', intent, error };
  }

  function failSlot(
    slot: Slot,
    error: SaveError,
    snapshot: S | null,
    durationMs: number | null,
  ): void {
    settle(slot.waiters, failed(error, slot.command.kind));
    setState(failureState(slot.command.kind, error));
    reportFailure(slot, error, snapshot, durationMs);
    drain();
  }

  function reportFailure(
    slot: Slot,
    error: SaveError,
    snapshot: S | null,
    durationMs: number | null,
  ): void {
    report({
      command: slot.command,
      error,
      persisted: snapshot !== null && snapshot.id !== null,
      durationMs,
    });
  }

  function report(failure: SaveFailure): void {
    if (!ports.onSaveFailed) {
      return;
    }
    try {
      ports.onSaveFailed(failure);
    } catch (cause) {
      reportListenerError(cause);
    }
  }

  function blankToDefault(title: string): string {
    return title.trim() ? title : DEFAULT_TITLE;
  }

  // Status is the one rule the slug port cannot know; it answers custom/same-title/frozen itself.
  function proposeSlug(snapshot: S, signal: AbortSignal): Promise<SlugProposal | null> {
    if (snapshot.slug && snapshot.status !== 'draft') {
      return Promise.resolve(null);
    }
    return ports.slug.fromTitle(blankToDefault(snapshot.title), snapshot.id, signal);
  }

  function buildRequest(
    command: SaveCommand,
    snapshot: S,
    proposal: SlugProposal | null,
  ): SaveRequest<S> {
    return {
      command,
      snapshot,
      title: blankToDefault(snapshot.title),
      slug: proposal?.source === 'generated' ? proposal.slug : snapshot.slug,
      target: resolveTarget(command, snapshot),
      saveRevision: command.requiresRevision,
    };
  }

  function dropInFlight(slot: Slot, snapshot: S): boolean {
    const reason = dropReason(slot, snapshot);
    if (!reason) {
      return false;
    }
    inFlight = null;
    inFlightAbort = null;
    settle(slot.waiters, dropped(reason));
    drain();
    return true;
  }

  // A settings-only hold says nothing about the canvas, so clean settings release it.
  function releaseValidationOnClean(command: SaveCommand, snapshot: S): void {
    if (hold?.source !== 'local-validation') {
      return;
    }
    const clean =
      hold.settingsOnly && isSettingsOnly(command, snapshot)
        ? !snapshot.settingsDirty
        : !snapshot.isDirty;
    if (clean) {
      hold = null;
    }
  }

  function dropReason(slot: Slot, snapshot: S): DropReason | null {
    releaseValidationOnClean(slot.command, snapshot);
    const { kind } = slot.command;
    // The leave decision may predate a collision or behind() answer that lands while it waits.
    if (kind === 'leave' && wouldCollide(snapshot)) {
      return 'conflict';
    }
    if (!isBackgroundIntent(kind)) {
      return null;
    }
    if (isDraftOnlyIntent(kind) && snapshot.status !== 'draft') {
      return 'not-draft';
    }
    if (!(isSettingsOnly(slot.command, snapshot) ? snapshot.settingsDirty : snapshot.isDirty)) {
      return 'clean';
    }
    return backgroundDropReason(slot.command, snapshot);
  }

  async function run(slot: Slot): Promise<void> {
    clearTimers(slot.waiters);
    slot.command = withRevision(slot.command, slot.waiters);

    let snapshot: S;
    try {
      snapshot = ports.getSnapshot();
    } catch (cause) {
      failSlot(slot, toSaveError(cause), readSnapshot(), null);
      return;
    }
    // A settings-only request carries no canvas, so draft-only riders stay unsaved.
    if (isSettingsOnly(slot.command, snapshot)) {
      const riders = slot.waiters.filter((waiter) => isDraftOnlyIntent(waiter.command.kind));
      slot.waiters = slot.waiters.filter((waiter) => !isDraftOnlyIntent(waiter.command.kind));
      settle(riders, dropped('not-draft'));
    }
    const early = dropReason(slot, snapshot);
    if (early) {
      settle(slot.waiters, dropped(early));
      // Settings back to their saved values end the refusal they met.
      if (
        early === 'clean' &&
        isSettingsOnly(slot.command, snapshot) &&
        state.kind === 'error' &&
        state.intent === 'settings'
      ) {
        setState(deriveState({ keepHalt: false }));
      }
      drain();
      return;
    }

    inFlight = { slot, submittedVersion: null };
    const abort = new AbortController();
    inFlightAbort = abort;
    setState(deriveState());

    let outcome: SaveOutcome<R>;
    let executeStartedAt: number | null = null;
    let sent: P | null = null;
    try {
      await ports.slug.settled();
      if (disposed) {
        return;
      }
      // Every await re-reads the post and re-runs the drop rules on it; the payload reflects the post as it is now.
      snapshot = ports.getSnapshot();
      if (dropInFlight(slot, snapshot)) {
        return;
      }
      if (unconfirmed && ports.confirm) {
        const confirmation = await ports.confirm(unconfirmed, abort.signal);
        if (disposed) {
          return;
        }
        if (!confirmation.ok) {
          inFlight = null;
          inFlightAbort = null;
          handleError(slot, snapshot, confirmation.error, null);
          return;
        }
        const landed = unconfirmed;
        unconfirmed = null;
        if (confirmation.result) {
          await ports.reconcile(landed, confirmation.result);
          if (disposed) {
            return;
          }
          snapshot = ports.getSnapshot();
          if (dropInFlight(slot, snapshot)) {
            return;
          }
        }
      }
      const proposal = await proposeSlug(snapshot, abort.signal);
      if (disposed) {
        return;
      }
      if (proposal) {
        snapshot = ports.getSnapshot();
        if (dropInFlight(slot, snapshot)) {
          return;
        }
      }
      const preparation = await ports.prepare(
        buildRequest(slot.command, snapshot, proposal),
        abort.signal,
      );
      if (disposed) {
        return;
      }
      if (!preparation.ok) {
        if (preparation.error.kind === 'validation') {
          // Local validation holds content without retaining a publish/email target.
          // An explicit caller still receives a failure immediately.
          hold = {
            version: snapshot.version,
            source: 'local-validation',
            error: preparation.error,
            settingsOnly: isSettingsOnly(slot.command, snapshot),
          };
          inFlight = null;
          inFlightAbort = null;
          settle(
            slot.waiters,
            isBackgroundIntent(slot.command.kind)
              ? { kind: 'blocked', error: preparation.error }
              : failed(preparation.error, slot.command.kind),
          );
          if (!isBackgroundIntent(slot.command.kind)) {
            setState(failureState(slot.command.kind, preparation.error));
            reportFailure(slot, preparation.error, snapshot, null);
          }
          drain();
          return;
        }
        outcome = { ok: false, error: preparation.error };
      } else {
        if (hold?.source === 'local-validation') {
          hold = null;
        }
        inFlight.submittedVersion = snapshot.version;
        setState(deriveState());
        if (disposed) {
          return;
        }
        executeStartedAt = Date.now();
        sent = preparation.prepared;
        outcome = await ports.execute(preparation.prepared, abort.signal);
        if (disposed) {
          return;
        }
        if (outcome.ok) {
          await ports.reconcile(preparation.prepared, outcome.result);
        }
      }
    } catch (cause) {
      outcome = { ok: false, error: toSaveError(cause) };
    }

    if (disposed) {
      return;
    }
    inFlight = null;
    inFlightAbort = null;

    if (outcome.ok) {
      hold = null;
      conflict = null;
      settle(slot.waiters, {
        kind: 'saved',
        result: outcome.result,
        executedAs: slot.command.kind,
      });
      drain();
      return;
    }
    // A create's id is unknown until it answers, so only an update can be read back.
    if (
      sent?.snapshot.id &&
      (outcome.error.kind === 'transport' || outcome.error.kind === 'unknown')
    ) {
      unconfirmed = sent;
    }
    handleError(
      slot,
      snapshot,
      outcome.error,
      executeStartedAt === null ? null : Date.now() - executeStartedAt,
    );
  }

  function handleError(slot: Slot, snapshot: S, error: SaveError, durationMs: number | null): void {
    const intent = slot.command.kind;

    if (error.kind === 'session-invalid') {
      frozen = { slot, error, persisted: snapshot.id !== null, durationMs };
      setState({ kind: 'reauth-pending', intent });
      return;
    }

    // Core also refuses a status change on its own rules, such as a Contributor's
    // publish, so a forbidden status change refuses that command alone and the post
    // stays editable.
    if (
      error.kind === 'not-found' ||
      (error.kind === 'forbidden' && !changesStatus(slot.command, snapshot))
    ) {
      const dropWaiters: Waiter[] = [];
      clearTimers(dropWaiters);
      if (pending) {
        dropWaiters.push(...pending.waiters);
        pending = null;
      }
      settle(dropWaiters, dropped('halted'));
      settle(slot.waiters, failed(error, intent));
      setState(
        error.kind === 'not-found' && !snapshot.id
          ? { kind: 'crashed' }
          : { kind: 'halted', error },
      );
      reportFailure(slot, error, snapshot, durationMs);
      return;
    }

    // No automatic retry against the stale baseline: queued work is dropped, an explicit retry is the way out.
    if (error.kind === 'conflict') {
      conflict = { updatedAt: snapshot.updatedAt, error, intent };
      const dropWaiters: Waiter[] = [];
      clearTimers(dropWaiters);
      if (pending) {
        dropWaiters.push(...pending.waiters);
        pending = null;
      }
      settle(dropWaiters, dropped('conflict'));
      settle(slot.waiters, failed(error, intent));
      setState({ kind: 'conflict', intent, error });
      reportFailure(slot, error, snapshot, durationMs);
      return;
    }

    // A publish limit says nothing about whether draft content can be saved.
    if (
      error.kind === 'validation' ||
      (error.kind === 'host-limit' && !changesStatus(slot.command, snapshot))
    ) {
      hold = { version: snapshot.version, source: 'server', error };
    }
    failSlot(slot, error, snapshot, durationMs);
  }

  function captureCommand(
    kind: DispatchIntent,
    snapshot: S | null,
    options?: PublishOptions & SettingsSaveOptions,
  ): SaveCommand {
    if (isStatusIntent(kind) && snapshot) {
      const target = deriveTarget(kind, snapshot, options);
      return {
        kind,
        target,
        requiresRevision: false,
        requiresReconfirmation: target.status !== snapshot.status,
      };
    }
    return {
      kind,
      requiresRevision: kind === 'explicit' || kind === 'leave',
      requiresReconfirmation: false,
      ...(kind === 'settings' && options?.retry ? { retry: true } : {}),
    };
  }

  function dispatch(
    kind: DispatchIntent,
    options?: PublishOptions & SettingsSaveOptions,
  ): Promise<SaveCompletion> {
    return new Promise<SaveCompletion>((resolve) => {
      if (disposed) {
        resolve(dropped('disposed'));
        return;
      }
      if (isTerminal()) {
        resolve(dropped('halted'));
        return;
      }

      let snapshot: S | null = null;
      if (isBackgroundIntent(kind) || isStatusIntent(kind)) {
        try {
          snapshot = ports.getSnapshot();
        } catch (cause) {
          resolve(failed(toSaveError(cause), kind));
          return;
        }
      }
      const waiter: Waiter = { command: captureCommand(kind, snapshot, options), resolve };

      if (!isBackgroundIntent(kind) || !snapshot) {
        const waiters = [waiter];
        clearTimers(waiters);
        enqueue(waiter.command, waiters);
        return;
      }

      // A clean refetch can keep the edit version unchanged; release local
      // validation before the version-based suppression check.
      releaseValidationOnClean(waiter.command, snapshot);
      const reason = backgroundDropReason(waiter.command, snapshot);
      if (reason) {
        setState(deriveState());
        resolve(dropped(reason));
        return;
      }
      if (kind === 'field' || kind === 'settings') {
        enqueue(waiter.command, [waiter]);
        return;
      }
      armTimedCycle();
      if (snapshot.id === null && hold?.source !== 'local-validation') {
        enqueue(waiter.command, [waiter]);
        return;
      }
      restartDebounce(waiter);
    });
  }

  function readSnapshot(): S | null {
    try {
      return ports.getSnapshot();
    } catch {
      return null;
    }
  }

  // Judged by the resolved effect against the current post, not by the intent label.
  function needsReconfirmation(command: SaveCommand, snapshot: S | null): boolean {
    return snapshot ? changesStatus(command, snapshot) : command.requiresReconfirmation;
  }

  function reauthSucceeded(): void {
    if (!frozen || disposed) {
      return;
    }
    const slots = pending ? [frozen.slot, pending] : [frozen.slot];
    frozen = null;
    pending = null;
    const snapshot = readSnapshot();
    let reconfirm = false;
    for (const slot of slots) {
      // Internal autosaves have work to retry even without a caller awaiting it.
      if (slot.waiters.length === 0) {
        if (needsReconfirmation(slot.command, snapshot)) {
          reconfirm = true;
        } else {
          coalesce(slot.command, []);
        }
      }
      for (const waiter of slot.waiters) {
        if (needsReconfirmation(waiter.command, snapshot)) {
          waiter.resolve({ kind: 'needs-retry' });
          reconfirm = true;
        } else {
          coalesce(waiter.command, [waiter]);
        }
      }
    }
    // Content a disarmed status command would have carried resumes through the normal autosave path.
    if (reconfirm && !pending) {
      resumeAutosave(snapshot);
    }
    drain();
  }

  function resumeAutosave(snapshot: S | null): void {
    if (!snapshot) {
      // The re-armed autosave re-reads the snapshot and surfaces a failure instead of abandoning content.
      armTimedCycle();
      restartDebounce();
      return;
    }
    if (
      snapshot.status !== 'draft' ||
      !snapshot.isDirty ||
      backgroundDropReason(AUTOSAVE, snapshot)
    ) {
      return;
    }
    armTimedCycle();
    if (snapshot.id === null && hold?.source !== 'local-validation') {
      enqueue(AUTOSAVE, []);
      return;
    }
    restartDebounce();
  }

  function reauthAbandoned(): void {
    if (!frozen || disposed) {
      return;
    }
    const { slot, error, persisted, durationMs } = frozen;
    frozen = null;
    settle(slot.waiters, failed(error, slot.command.kind));
    const waiters: Waiter[] = [];
    clearTimers(waiters);
    if (pending) {
      waiters.push(...pending.waiters);
      pending = null;
    }
    for (const waiter of waiters) {
      waiter.resolve(failed(error, waiter.command.kind));
    }
    setState(failureState(slot.command.kind, error));
    report({ command: slot.command, error, persisted, durationMs });
  }

  // A server document that no longer carries the rejected updated_at ends the
  // halt the collision caused. A candidate lets the caller check before replacing it.
  function contentReloaded(
    updatedAt?: string,
    adopt?: () => void,
    options: ReloadOptions = {},
  ): boolean {
    const snapshot = readSnapshot();
    const candidate = updatedAt ?? snapshot?.updatedAt;
    if (
      adopting ||
      disposed ||
      isTerminal() ||
      inFlight ||
      frozen ||
      !isCollisionToken(candidate) ||
      candidate === conflict?.updatedAt ||
      // Unsaved work is replaced only when the writer chose that, and never work done after the read.
      (snapshot?.isDirty !== false &&
        (!options.discardUnsaved ||
          (options.readAtVersion !== undefined && snapshot?.version !== options.readAtVersion)))
    ) {
      return false;
    }
    // Consume recovery before adoption can notify its own subscribers and reenter.
    conflict = null;
    hold = null;
    unconfirmed = null;
    adopting = true;
    adopt?.();
    adopting = false;
    if (disposed) {
      return false;
    }
    setState(deriveState({ keepHalt: false }));
    return true;
  }

  function queueSettled(): Promise<void> {
    return new Promise<void>((resolve) => {
      const check = () => {
        if ((!inFlight && !pending) || frozen || disposed || isTerminal()) {
          transitionWatchers.delete(check);
          resolve();
        }
      };
      transitionWatchers.add(check);
      check();
    });
  }

  function leaveRequested(): Promise<LeaveDecision> {
    if (!leaveInProgress) {
      leaveInProgress = decideLeave().finally(() => {
        leaveInProgress = null;
      });
    }
    return leaveInProgress;
  }

  // Loops until nothing is in flight, pending, or armed, re-reading the post after every wait.
  // Fails closed: an unreadable snapshot asks for confirmation; a disposed engine lets the caller go.
  async function decideLeave(): Promise<LeaveDecision> {
    let saveOnLeavePerformed = false;
    for (;;) {
      if (disposed) {
        return 'proceed';
      }
      const snapshot = readSnapshot();
      if (!snapshot) {
        return 'confirm';
      }
      // A frozen command has not completed even when its input snapshot is
      // clean (for example, publishing an otherwise unchanged draft).
      if (frozen) {
        return 'confirm';
      }
      if (isTerminal()) {
        return snapshot.isDirty ? 'confirm' : 'proceed';
      }
      const canSaveOnLeave =
        !saveOnLeavePerformed &&
        snapshot.isDirty &&
        snapshot.status === 'draft' &&
        !wouldCollide(snapshot);
      if (canSaveOnLeave && snapshot.changedSinceLastRevision) {
        saveOnLeavePerformed = true;
        await dispatch('leave');
        continue;
      }
      if (inFlight || pending) {
        await queueSettled();
        continue;
      }
      if (!snapshot.isDirty) {
        return 'proceed';
      }
      if (canSaveOnLeave && (debounce || timedCycle)) {
        saveOnLeavePerformed = true;
        await dispatch('leave');
        continue;
      }
      return 'confirm';
    }
  }

  function subscribe(listener: (state: SaveEngineState) => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;
    inFlightAbort?.abort();
    inFlightAbort = null;
    const waiters: Waiter[] = [];
    clearTimers(waiters);
    for (const slot of [inFlight?.slot ?? null, pending, frozen?.slot ?? null]) {
      if (slot) {
        waiters.push(...slot.waiters);
      }
    }
    inFlight = null;
    pending = null;
    frozen = null;
    settle(waiters, dropped('disposed'));
    setState({ kind: 'disposed' });
    listeners.clear();
  }

  return {
    dispatch,
    getState: () => state,
    getPendingSave,
    getUnconfirmed: () => unconfirmed,
    subscribe,
    reauthSucceeded,
    reauthAbandoned,
    contentReloaded,
    leaveRequested,
    dispose,
  };
}
