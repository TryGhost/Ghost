import { useEffect, useState } from 'react';
import * as Sentry from '@sentry/react';
import { presenceTabId } from '@tryghost/admin-x-framework/api/presence';
import { COUNTED_TAG } from '@/sentry/counted';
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

/** Fail-open is reported for this share of editor opens. */
export const FAIL_OPEN_SAMPLE_RATE = 0.1;

const LOCKED: ReadonlySet<LeaseState> = new Set([
  'pending',
  'own_tab',
  'other',
  'taking',
  'outdated',
]);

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

/** A bucket keeps a duration usable as a tag. */
function ageBucket(ms: number): string {
  if (ms < 2_000) {
    return '<2s';
  }
  return ms <= 10_000 ? '2-10s' : '>10s';
}

function sizeBucket(chars: number): string {
  if (chars < 20) {
    return '<20';
  }
  return chars <= 200 ? '20-200' : '>200';
}

function othersBucket(others: number): string {
  return others < 2 ? String(others) : '2+';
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

/**
 * Reports what the lease does in one editor open: scope tags on every event, a
 * `lease` context, a breadcrumb per change, and messages for typing it discarded
 * or refused, takeovers and failing open. Lengths and counts only, never content.
 */
export class LeaseTelemetry implements LeaseObserver {
  readonly enabled: boolean;
  private readonly now: () => number;
  private readonly sampled: boolean;
  private snapshot: LeaseSnapshot | null = null;
  private stateSince = 0;
  private lockSince = 0;
  private takingFrom: LeaseState | null = null;
  /** A loss already reported; a pause can show it again before the tab edits again. */
  private lossReported = false;
  private failedOpenReported = false;
  private lastPollStatus: number | null = null;
  private lastAnswerAt: number | null = null;
  private consecutiveFailures = 0;
  private refusedKeys = 0;
  private refusedReason: LeaseState | null = null;
  private readonly counts = {
    takeovers: 0,
    losses: 0,
    race_reverts: 0,
    outdated: 0,
    fail_opens: 0,
  };

  constructor(
    enabled: boolean,
    { now = Date.now, random = Math.random }: LeaseTelemetryClock = {},
  ) {
    this.enabled = enabled;
    this.now = now;
    this.sampled = random() < FAIL_OPEN_SAMPLE_RATE;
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
    this.counts.fail_opens += 1;
    this.publishContext();
    if (this.failedOpenReported || !this.sampled) {
      return;
    }
    this.failedOpenReported = true;
    const state = this.snapshot?.state;
    this.message('Editor lease failed open', 'warning', {
      lease_fail_open: reason,
      was_holding: state === 'mine',
      was_locked: state !== undefined && LOCKED.has(state),
      sample_rate: FAIL_OPEN_SAMPLE_RATE,
    });
  }

  /** Called just before what the tab typed in the last `dirtyMs` is put back. */
  discardingTyping(event: 'race_revert', dirtyMs: number, lengths: DiscardedLengths): void {
    this.counts.race_reverts += 1;
    this.message(
      'Editor lease discarded typing',
      'warning',
      {
        lease_event: event,
        dirty_age: ageBucket(dirtyMs),
        ...(lengths.after === null
          ? {}
          : { discard_size: sizeBucket(Math.max(0, lengths.before - lengths.after)) }),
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
    const previous = this.snapshot;
    this.snapshot = next;
    const now = this.now();
    if (!previous) {
      this.stateSince = now;
      this.lockSince = now;
      this.publishTags();
      this.publishContext();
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
        this.tookOver(now - this.stateSince, next.heard);
      }
      this.takingFrom = null;
    }
    if (next.state === 'mine' || next.state === 'free') {
      this.lossReported = false;
    }
    if (next.lost && !this.lossReported) {
      this.lossReported = true;
      this.counts.losses += 1;
      this.message('Editor lease taken over', 'info', {
        lease_event: 'lost',
        own_tab: next.state === 'own_tab',
        dirty: next.dirty,
      });
    }
    if (next.state === 'outdated') {
      this.counts.outdated += 1;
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
    if (state === undefined || !LOCKED.has(state)) {
      return;
    }
    this.refusedKeys += 1;
    this.refusedReason ??= state;
  }

  /** Ends a lock the page is going away under; a closing tab runs no unmount. */
  pageHidden(): void {
    this.endLock(this.now());
  }

  publishTags(): void {
    Sentry.setTags(this.scopeTags());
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
    this.publishTags();
    this.publishContext();
  }

  /** Ends the editor open: reports a lock still refusing keys and clears what it put on the scope. */
  dispose(): void {
    this.endLock(this.now());
    Sentry.setTags({
      editor_lease: undefined,
      presence_polling: undefined,
      lease_state: undefined,
      others_present: undefined,
    });
    Sentry.setContext('lease', null);
  }

  private tookOver(waitMs: number, heard: boolean): void {
    this.counts.takeovers += 1;
    this.message(
      'Editor lease taken over',
      'info',
      { lease_event: 'took', own_tab: this.takingFrom === 'own_tab', heard },
      { lease_takeover: { wait_ms: waitMs } },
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
    if (this.enabled) {
      Sentry.setContext('lease', this.context());
    }
  }

  private message(
    message: string,
    level: Sentry.SeverityLevel,
    tags: Record<string, string | number | boolean>,
    contexts: Record<string, Record<string, unknown>> = {},
  ): void {
    // The scope still carries the state the tab was in when this happened: tags move on after.
    Sentry.captureMessage(message, {
      level,
      tags: { ...tags, [COUNTED_TAG]: true },
      contexts: { lease: this.context(), ...contexts },
    });
  }
}

/** One `LeaseTelemetry` per editor open, on the Sentry scope while the editor is mounted. */
export function useLeaseTelemetry(enabled: boolean): LeaseTelemetry {
  const [telemetry] = useState(() => new LeaseTelemetry(enabled));
  useEffect(() => {
    telemetry.attach();
    const pageHidden = () => telemetry.pageHidden();
    window.addEventListener('pagehide', pageHidden);
    return () => {
      window.removeEventListener('pagehide', pageHidden);
      telemetry.dispose();
    };
  }, [telemetry]);
  return telemetry;
}

/** Feeds each render's lease to `telemetry`, and counts keys the editor ignores while locked. */
export function useLeaseTelemetrySnapshot(
  telemetry: LeaseTelemetry,
  snapshot: LeaseSnapshot,
): void {
  const { state, polling, heard, lost, dirty, others } = snapshot;
  useEffect(() => {
    telemetry.update({ state, polling, heard, lost, dirty, others });
  }, [telemetry, state, polling, heard, lost, dirty, others]);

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
