import { useEffect, useState } from 'react';
import * as Sentry from '@sentry/react';
import { presenceTabId } from '@tryghost/admin-x-framework/api/presence';
import { COUNTED_TAG } from '@/sentry/counted';
import type { PostStatus, SaveCompletion } from '@/editor/engine/save-engine';
import { discardSizeBucket, unsavedAgeBucket } from '@/editor/report-error';
import type { FailOpenReason, LeaseObserver, LeaseStatus } from '@/shared/presence/use-presence';
import { isRefusedTyping } from './refused-typing';
import type { EditLease } from './use-edit-lease';

/**
 * What the lease means for this tab, as reported: `off` without the flag, `none`
 * with the flag but no lease to obey (failed open, an older server, or a post not
 * yet created), `own_tab` and `other` while locked behind a holder.
 */
export type LeaseState =
  | 'off'
  | 'none'
  | 'pending'
  | 'free'
  | 'mine'
  | 'own_tab'
  | 'other'
  | 'taking'
  | 'outdated';

/** A missing endpoint is mostly polling turned off on purpose, so its fail-open is sampled. */
export const UNSUPPORTED_SAMPLE_RATE = 0.1;
/** Editor opens reported, as the denominator for every rate, in both arms. */
export const OPENED_SAMPLE_RATE = 0.01;

const LOCKED: ReadonlySet<LeaseState> = new Set([
  'pending',
  'own_tab',
  'other',
  'taking',
  'outdated',
]);

/** Locked behind a holder, or taking the lease from one. */
const HELD: ReadonlySet<LeaseState> = new Set(['own_tab', 'other', 'taking']);

export function leaseState(enabled: boolean, lease: LeaseStatus, edit: EditLease): LeaseState {
  if (!enabled) {
    return 'off';
  }
  if (edit.locked) {
    if (edit.reason === 'held') {
      return edit.ownTab ? 'own_tab' : 'other';
    }
    return edit.reason;
  }
  if (lease === null) {
    return 'none';
  }
  if (lease === 'pending' || lease === 'free') {
    return lease;
  }
  return 'mine';
}

/** What a discard drops, as a tag; nothing when the copy it puts back is not known. */
function discardSize({ before, after }: DiscardedLengths): { discard_size?: string } {
  return after === null ? {} : { discard_size: discardSizeBucket(Math.abs(before - after)) };
}

/** How long the work is unsaved and what the post is, as tags; no age while nothing is unsaved. */
function documentTags({ unsavedMs, postStatus }: DocumentFacts): Record<string, string> {
  return {
    post_status: postStatus,
    ...(unsavedMs === null ? {} : { dirty_age: unsavedAgeBucket(unsavedMs) }),
  };
}

/** A flush's result, as a tag: what happened to it, or why it was not sent. */
function flushResult(completion: SaveCompletion): string {
  return completion.kind === 'dropped' ? completion.reason : completion.kind;
}

function othersBucket(others: number): string {
  return others < 2 ? String(others) : '2+';
}

/** The last poll's answer, as a tag: `none` before any, `0` when nothing answered. */
function pollStatusTag(status: number | null): string {
  if (status === null) {
    return 'none';
  }
  if (status >= 500) {
    return '5xx';
  }
  if (status >= 200 && status < 300) {
    return '2xx';
  }
  return [0, 403, 404, 422, 429].includes(status) ? String(status) : 'other';
}

function failuresBucket(failures: number): string {
  if (failures < 2) {
    return String(failures);
  }
  return failures < 5 ? '2-4' : '5+';
}

export interface LeaseSnapshot {
  state: LeaseState;
  /** The live `editorPresencePolling` flag. */
  polling: boolean;
  /** The tab it took the lease from has said it knows. */
  heard: boolean;
  /** This tab held the lease and it was taken. */
  lost: boolean;
  dirty: boolean;
  /** Other users on the document. */
  others: number;
  /** An outdated lock found by the read after a lapsed hold, or by asking again after a read told nothing. */
  outdatedBy?: 'lapse' | 'recheck';
}

export interface LeaseTelemetryClock {
  now?: () => number;
  random?: () => number;
}

/** Characters in the document as the writer has it, and in the copy it is put back to. */
export interface DiscardedLengths {
  before: number;
  after: number | null;
}

/** What the document is when a report needs it. */
export interface DocumentFacts {
  /** How long the document has been unsaved; null while nothing is. */
  unsavedMs: number | null;
  postStatus: PostStatus;
}

/** A loss waits for its flush to settle, so the report says whether the work was saved. */
interface PendingLoss {
  /** Read as the loss happened, as the scope and context would have said then. */
  tags: Record<string, string | boolean>;
  context: Record<string, unknown>;
  /** The flush the loss sent: started in the same render, just before the loss is seen. */
  flushNumber: number;
  flush: string | null;
}

/**
 * Reports what the lease does in one editor open: scope tags on every event, a
 * `lease` context, a breadcrumb per change, and messages for typing it discarded
 * or refused, takeovers and failing open. Lengths and counts only, never content.
 */
export class LeaseTelemetry implements LeaseObserver {
  readonly enabled: boolean;
  private readonly now: () => number;
  /** One draw per editor open, so each sampled report is a fixed share of opens. */
  private readonly draw: number;
  private disposed = false;
  private openedReported = false;
  private outdatedReported = false;
  private lengths: () => DiscardedLengths = () => ({ before: 0, after: null });
  private facts: () => DocumentFacts = () => ({ unsavedMs: null, postStatus: 'draft' });
  private pendingLoss: PendingLoss | null = null;
  private flushes = 0;
  private snapshot: LeaseSnapshot | null = null;
  private stateSince = 0;
  private lockSince = 0;
  private takingFrom: LeaseState | null = null;
  /** A loss already reported; a pause can show it again before the tab edits again. */
  private lossReported = false;
  private readonly failedOpenReported = new Set<FailOpenReason>();
  private lastPollStatus: number | null = null;
  private lastAnswerAt: number | null = null;
  private consecutiveFailures = 0;
  private refusedKeys = 0;
  private refusedReason: LeaseState | null = null;
  /** A lost race is discarding typing; its revert effect runs before the snapshot of the same commit. */
  private raceDiscarding = false;
  /** The unsaved work was typed, at least in part, while this tab held the lease. */
  private heldWhileUnsaved = false;
  /** Unsaved work already reported locked; one report until the tab has nothing unsaved. */
  private unsavedLockReported = false;
  private readonly counts = {
    takeovers: 0,
    losses: 0,
    race_reverts: 0,
    reload_discards: 0,
    outdated: 0,
    fail_opens: 0,
    unsaved_locks: 0,
  };

  constructor(
    enabled: boolean,
    { now = Date.now, random = Math.random }: LeaseTelemetryClock = {},
  ) {
    this.enabled = enabled;
    this.now = now;
    this.draw = random();
  }

  /** How long the document is now, and the copy a discard puts back, read when a report needs them. */
  measureWith(lengths: () => DiscardedLengths, facts?: () => DocumentFacts): void {
    this.lengths = lengths;
    if (facts) {
      this.facts = facts;
    }
  }

  /** A lost lease sent its draft save; what it returns names that save when it settles. */
  flushStarted(): number {
    this.flushes += 1;
    return this.flushes;
  }

  /** A lost lease's draft save settled; the loss that sent it is reported with the result. */
  flushed(completion: SaveCompletion, flushNumber: number): void {
    if (this.pendingLoss?.flushNumber !== flushNumber) {
      return;
    }
    this.pendingLoss.flush = flushResult(completion);
    this.reportLoss();
  }

  /** A hidden page may never come back or fire `pagehide`, so a loss still waiting is sent. */
  pageBackgrounded(): void {
    this.reportLoss();
  }

  /**
   * Tags for a failed save, carried by the save itself: it can fail after the
   * editor has closed, when the scope no longer says, or says another editor's.
   */
  saveFailureTags(): Record<string, string | boolean> {
    return {
      ...this.scopeTags(),
      ...(this.enabled && this.snapshot ? { lease_lost_before_save: this.snapshot.lost } : {}),
    };
  }

  context(): Record<string, unknown> {
    return {
      ...this.counts,
      last_poll_status: this.lastPollStatus,
      ms_since_last_answer: this.lastAnswerAt === null ? null : this.now() - this.lastAnswerAt,
      consecutive_failures: this.consecutiveFailures,
      presence_others: this.snapshot?.others ?? 0,
      tab: presenceTabId(),
    };
  }

  /** Each presence poll's HTTP status; 0 when nothing answered. */
  polled(status: number): void {
    if (this.disposed) {
      return;
    }
    this.lastPollStatus = status;
    if (status >= 200 && status < 300) {
      this.lastAnswerAt = this.now();
      this.consecutiveFailures = 0;
    } else {
      this.consecutiveFailures += 1;
    }
    this.publishContext();
  }

  failedOpen(reason: FailOpenReason): void {
    if (this.disposed) {
      return;
    }
    this.counts.fail_opens += 1;
    this.publishContext();
    const rate = reason === 'unsupported' ? UNSUPPORTED_SAMPLE_RATE : 1;
    if (this.failedOpenReported.has(reason) || this.draw >= rate) {
      return;
    }
    this.failedOpenReported.add(reason);
    const state = this.snapshot?.state;
    this.message('Editor lease failed open', 'warning', {
      lease_fail_open: reason,
      was_holding: state === 'mine',
      was_locked: state !== undefined && LOCKED.has(state),
      last_poll_status: pollStatusTag(this.lastPollStatus),
      consecutive_failures: failuresBucket(this.consecutiveFailures),
      // An editor opened in a hidden page does not poll until shown, so its first answer can only time out.
      page_hidden: document.visibilityState === 'hidden',
      sample_rate: rate,
    });
  }

  /** A reload the writer confirmed on the outdated notice landed, discarding their unsaved work, as it was before. */
  reloadDiscarded(lengths: DiscardedLengths, facts: DocumentFacts = this.facts()): void {
    if (this.disposed) {
      return;
    }
    this.counts.reload_discards += 1;
    this.message('Editor lease discarded typing', 'warning', {
      lease_event: 'reload_discarded',
      ...discardSize(lengths),
      ...documentTags(facts),
    });
  }

  /**
   * Measured just before what the tab typed in the last `dirtyMs` is put back, and reported once it
   * was: a revert that could not run falls back to a reload, which reports for itself.
   */
  discardingTyping(
    event: 'race_revert',
    dirtyMs: number,
    lengths: DiscardedLengths,
  ): (reverted: boolean) => void {
    this.raceDiscarding = true;
    return (reverted) => {
      if (reverted) {
        this.reportRaceRevert(event, dirtyMs, lengths);
      }
    };
  }

  private reportRaceRevert(event: 'race_revert', dirtyMs: number, lengths: DiscardedLengths): void {
    if (this.disposed) {
      return;
    }
    this.counts.race_reverts += 1;
    this.message(
      'Editor lease discarded typing',
      'warning',
      {
        lease_event: event,
        dirty_age: unsavedAgeBucket(dirtyMs),
        ...discardSize(lengths),
      },
      {
        lease_discard: {
          chars_before: lengths.before,
          chars_after: lengths.after,
          dirty_ms: dirtyMs,
        },
      },
    );
  }

  update(next: LeaseSnapshot): void {
    if (this.disposed) {
      return;
    }
    const previous = this.snapshot;
    this.snapshot = next;
    const raceDiscarding = this.raceDiscarding;
    this.raceDiscarding = false;
    if (!next.dirty) {
      this.heldWhileUnsaved = false;
      this.unsavedLockReported = false;
    } else if (next.state === 'mine') {
      this.heldWhileUnsaved = true;
    }
    const now = this.now();
    if (!previous) {
      this.stateSince = now;
      this.lockSince = now;
      this.publishTags();
      this.publishContext();
      this.opened();
      return;
    }
    if (previous.state === next.state) {
      if (previous.polling !== next.polling || previous.others !== next.others) {
        this.publishTags();
        this.publishContext();
      }
      return;
    }

    Sentry.addBreadcrumb({
      category: 'editor.lease',
      message: `${previous.state} → ${next.state}`,
      data: { from: previous.state, to: next.state, ms_in_from: now - this.stateSince },
    });
    if (next.state === 'taking') {
      this.takingFrom = previous.state;
    } else if (previous.state === 'taking') {
      if (next.state === 'mine' || next.state === 'outdated') {
        this.tookOver(now - this.stateSince, next.heard, next.state);
      }
      this.takingFrom = null;
    }
    if (next.state === 'mine' || next.state === 'free') {
      this.lossReported = false;
    }
    if (next.lost && !this.lossReported) {
      this.lossReported = true;
      // The loss reports this unsaved work; a later lock of it is the same episode.
      this.unsavedLockReported ||= next.dirty;
      this.counts.losses += 1;
      // An earlier loss whose flush is still out is sent as it stands.
      this.reportLoss();
      this.pendingLoss = {
        flushNumber: this.flushes,
        context: this.context(),
        tags: {
          lease_state: previous.state,
          lease_event: 'lost',
          own_tab: next.state === 'own_tab',
          dirty: next.dirty,
          ...documentTags(this.facts()),
        },
        flush: null,
      };
    }
    if (!next.lost && next.dirty && (next.state === 'own_tab' || next.state === 'other')) {
      this.lockedUnsaved(previous.state, next.state, raceDiscarding);
    }
    if (next.state === 'outdated' && !this.outdatedReported) {
      this.outdatedReported = true;
      this.counts.outdated += 1;
      // A lapse's read or asking again says it found it; otherwise, from an open editing tab its own
      // claim found the copy behind, and from any other catching up did.
      this.message('Editor lease outdated', 'warning', {
        lease_event: next.outdatedBy ?? (previous.state === 'mine' ? 'claim_behind' : 'catch_up'),
        ...discardSize(this.lengths()),
        ...documentTags(this.facts()),
      });
    } else if (next.state !== 'outdated') {
      this.outdatedReported = false;
    }

    const wasLocked = LOCKED.has(previous.state);
    const locked = LOCKED.has(next.state);
    if (wasLocked && !locked) {
      this.endLock(now);
    } else if (!wasLocked && locked) {
      this.lockSince = now;
    }
    this.stateSince = now;
    this.publishTags();
    this.publishContext();
  }

  /** A key the locked editor ignored; reported once per lock, when the lock ends. */
  refusedKey(): void {
    const state = this.snapshot?.state;
    if (this.disposed || state === undefined || !LOCKED.has(state)) {
      return;
    }
    this.refusedKeys += 1;
    this.refusedReason ??= state;
  }

  /** Ends a lock the page is going away under; a closing tab runs no unmount. */
  pageHidden(): void {
    this.endLock(this.now());
    this.reportLoss();
  }

  publishTags(): void {
    if (!this.disposed) {
      Sentry.setTags(this.scopeTags());
    }
  }

  private scopeTags(): Record<string, string> {
    const snapshot = this.snapshot;
    if (!snapshot) {
      return { editor_lease: this.enabled ? 'on' : 'off' };
    }
    return {
      editor_lease: this.enabled ? 'on' : 'off',
      presence_polling: snapshot.polling ? 'on' : 'off',
      lease_state: snapshot.state,
      ...(snapshot.polling ? { others_present: othersBucket(snapshot.others) } : {}),
    };
  }

  /** Puts this editor open back on the scope, as a remounted effect does. */
  attach(): void {
    this.disposed = false;
    this.publishTags();
    this.publishContext();
  }

  /** Ends the editor open: reports a lock still refusing keys and clears what it put on the scope. */
  dispose(): void {
    this.endLock(this.now());
    this.reportLoss();
    this.disposed = true;
    Sentry.setTags({
      editor_lease: undefined,
      presence_polling: undefined,
      lease_state: undefined,
      others_present: undefined,
    });
    Sentry.setContext('lease', null);
  }

  /** Unsaved work kept behind a holder's lock without a loss; a lost race that discards it reports that instead. */
  private lockedUnsaved(from: LeaseState, to: LeaseState, raceDiscarding: boolean): void {
    if (raceDiscarding || this.unsavedLockReported || HELD.has(from) || from === 'outdated') {
      return;
    }
    this.unsavedLockReported = true;
    const facts = this.facts();
    this.counts.unsaved_locks += 1;
    this.message('Editor lease locked unsaved work', 'warning', {
      lease_event: 'locked_unsaved',
      lease_state: from,
      own_tab: to === 'own_tab',
      held_lease: this.heldWhileUnsaved,
      ...documentTags(facts),
    });
  }

  private tookOver(waitMs: number, heard: boolean, result: 'mine' | 'outdated'): void {
    this.counts.takeovers += 1;
    this.message(
      'Editor lease taken over',
      'info',
      { lease_event: 'took', own_tab: this.takingFrom === 'own_tab', heard, took_result: result },
      { lease_takeover: { wait_ms: waitMs } },
    );
  }

  /** Sends a loss with its flush's result, or `unsettled` when the editor goes first. */
  private reportLoss(): void {
    const loss = this.pendingLoss;
    if (!loss) {
      return;
    }
    this.pendingLoss = null;
    this.message(
      'Editor lease taken over',
      'info',
      { ...loss.tags, flush_outcome: loss.flush ?? 'unsettled' },
      { lease: loss.context },
    );
  }

  private endLock(now: number): void {
    if (this.refusedKeys === 0) {
      return;
    }
    this.message(
      'Editor refused typing while locked',
      'warning',
      { lock_reason: this.refusedReason ?? 'pending' },
      { lease_refused: { keys: this.refusedKeys, lock_ms: now - this.lockSince } },
    );
    this.refusedKeys = 0;
    this.refusedReason = null;
  }

  private publishContext(): void {
    if (this.enabled && !this.disposed) {
      Sentry.setContext('lease', this.context());
    }
  }

  /** In both arms, unlike every other report. */
  private opened(): void {
    if (this.openedReported || this.draw >= OPENED_SAMPLE_RATE) {
      return;
    }
    this.openedReported = true;
    this.send('Editor opened', 'info', { sample_rate: OPENED_SAMPLE_RATE }, {});
  }

  private message(
    message: string,
    level: Sentry.SeverityLevel,
    tags: Record<string, string | number | boolean>,
    contexts: Record<string, Record<string, unknown>> = {},
  ): void {
    if (this.enabled && !this.disposed) {
      this.send(message, level, tags, { lease: this.context(), ...contexts });
    }
  }

  private send(
    message: string,
    level: Sentry.SeverityLevel,
    tags: Record<string, string | number | boolean>,
    contexts: Record<string, Record<string, unknown>>,
  ): void {
    // The scope still carries the state the tab was in when this happened: tags move on after.
    Sentry.captureMessage(message, { level, tags: { ...tags, [COUNTED_TAG]: true }, contexts });
  }
}

/** One `LeaseTelemetry` per editor open, on the Sentry scope while the editor is mounted. */
export function useLeaseTelemetry(enabled: boolean): LeaseTelemetry {
  const [telemetry] = useState(() => new LeaseTelemetry(enabled));
  useEffect(() => {
    telemetry.attach();
    const pageHidden = () => telemetry.pageHidden();
    const backgrounded = () => {
      if (document.visibilityState === 'hidden') {
        telemetry.pageBackgrounded();
      }
    };
    window.addEventListener('pagehide', pageHidden);
    document.addEventListener('visibilitychange', backgrounded);
    return () => {
      window.removeEventListener('pagehide', pageHidden);
      document.removeEventListener('visibilitychange', backgrounded);
      telemetry.dispose();
    };
  }, [telemetry]);
  return telemetry;
}

/** Feeds each render's lease to `telemetry`, and counts keys the editor ignores while locked. */
export function useLeaseTelemetrySnapshot(
  telemetry: LeaseTelemetry,
  snapshot: LeaseSnapshot,
  lengths: () => DiscardedLengths,
  facts?: () => DocumentFacts,
): void {
  // Before the snapshot below, so a report it sends reads this render's lengths.
  useEffect(() => {
    telemetry.measureWith(lengths, facts);
  });
  const { state, polling, heard, lost, dirty, others, outdatedBy } = snapshot;
  useEffect(() => {
    telemetry.update({ state, polling, heard, lost, dirty, others, outdatedBy });
  }, [telemetry, state, polling, heard, lost, dirty, others, outdatedBy]);

  const locked = LOCKED.has(state);
  useEffect(() => {
    if (!locked) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (isRefusedTyping(event)) {
        telemetry.refusedKey();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [telemetry, locked]);
}
