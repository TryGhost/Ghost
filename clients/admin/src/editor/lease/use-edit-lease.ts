import { useEffect, useRef, useState } from 'react';
import type { ActivePresence } from '@/shared/presence/presence-api';
import type { LeaseStatus } from '@/shared/presence/use-presence';
import type { DocumentReloadOptions, ReloadOutcome } from '@/editor/session/use-editor-session';

/** Once the previous holder has gone, or has said it knows: time for its last save to land. */
export const TAKEOVER_GRACE_MS = 3_000;
/** For a previous holder still on the document: time for its next poll to tell it, and for its last save. */
export const TAKEOVER_MAX_MS = 12_000;
/** Work begun this recently is the few characters of a lost race, not work worth keeping in the tab. */
export const RACE_WINDOW_MS = 10_000;
/** A read of the latest copy this slow is given up on: the tab opens on the copy it has. */
export const CATCH_UP_MS = 5_000;
/** A tab that could not tell whether its copy is current asks again after this, while it may edit. */
export const RECHECK_MS = 10_000;
/** Each ask that tells nothing doubles the wait before the next, up to this. */
export const RECHECK_MAX_MS = 60_000;

/** Whether this tab may edit the document, and why not when it may not. */
export type EditLease =
  | { locked: false }
  /** Not known yet or, with `reading`, this tab is reading the latest copy before it opens. */
  | { locked: true; reason: 'pending'; reading?: true }
  | {
      locked: true;
      reason: 'held';
      userId: string;
      ownTab: boolean;
      /** This tab held the lease and it was taken. */
      lost: boolean;
      /** This tab began editing a moment after the holder did, and what it typed was put back. */
      raced: boolean;
    }
  /** This tab took the lease over and is waiting for the previous holder's last save. */
  | { locked: true; reason: 'taking' }
  /** This tab's unsaved work is on a version someone has since saved over. */
  | {
      locked: true;
      reason: 'outdated';
      /** Found by the read after this tab's own hold lapsed, or by asking again after a read told nothing. */
      foundBy?: OutdatedFinder;
    };

/** The checks a telemetry label tells apart from a claim's or an ordinary catch-up's. */
export type OutdatedFinder = 'lapse' | 'recheck';

export interface LeaseTrack {
  lease: LeaseStatus;
  /** The server has answered since the editor opened. */
  answered: boolean;
  /** Someone else held the lease at some point since this tab read the document, so its copy may be behind. */
  stale: boolean;
  /** This tab held the lease and another took it. */
  lost: boolean;
  /** The last holder other than this tab. */
  holder: string | null;
  /** Counts the times this tab became free to edit a copy that may be behind. */
  sync: number;
  syncing: boolean;
  /** The read under way follows this tab's own hold lapsing, so its copy may well be current. */
  lapsed: boolean;
  /** This tab's unsaved work is on a version the server has moved past. */
  outdated: boolean;
  /** Which check found it outdated, when that was a lapse's read or asking again. */
  outdatedBy: OutdatedFinder | null;
  /** A read meant to say whether this tab's copy is current failed or was given up on. */
  unchecked: boolean;
  /** Counts the answers to asking again, so an unanswered one is asked once more. */
  rechecks: number;
  /** Asks in a row that told nothing, which space out the next. */
  misses: number;
  /** Asking again found a later version and offered it to a clean tab; asked again once it is edited. */
  offered: boolean;
  /** Counts the times this tab took a free lease by starting to edit. */
  claims: number;
  /** Counts the times someone else turned out to hold a lease this tab had found free. */
  beaten: number;
  /** The last such time cost this tab what it had just typed. */
  raced: boolean;
}

export const INITIAL_TRACK: LeaseTrack = {
  lease: null,
  answered: false,
  stale: false,
  lost: false,
  holder: null,
  sync: 0,
  syncing: false,
  lapsed: false,
  outdated: false,
  outdatedBy: null,
  unchecked: false,
  rechecks: 0,
  misses: 0,
  offered: false,
  claims: 0,
  beaten: 0,
  raced: false,
};

const holds = (lease: LeaseStatus) => typeof lease === 'object' && lease !== null && lease.mine;
const isOthers = (lease: LeaseStatus) => typeof lease === 'object' && lease !== null && !lease.mine;

/** What a read about this tab's copy found: a later version, none, or nothing it could tell. */
type Check = 'outdated' | 'current' | 'unknown';

const checked = (newer: boolean | null): Check =>
  newer === null ? 'unknown' : newer ? 'outdated' : 'current';

/** A reload that read nothing, or whose copy was kept off typing begun meanwhile, tells nothing. */
const reloaded = (outcome: ReloadOutcome): Check =>
  outcome === 'failed' || outcome === 'superseded' ? 'unknown' : 'current';

/** What a new answer about the lease means for a tab that has seen the earlier ones. */
export function advanceLease(track: LeaseTrack, lease: LeaseStatus): LeaseTrack {
  if (lease === 'pending') {
    return { ...track, lease, stale: track.stale || track.answered, syncing: false, raced: false };
  }
  if (lease === null) {
    // No lease to obey, but a tab kept from editing may hold an old copy: it catches up first.
    return {
      ...track,
      lease,
      stale: track.stale || track.answered,
      raced: false,
      sync: track.stale ? track.sync + 1 : track.sync,
      syncing: track.stale,
      lapsed: track.stale ? false : track.lapsed,
    };
  }
  if (lease === 'free') {
    // Nobody holds it, so this tab may edit, once it has caught up on anyone who held it meanwhile.
    return {
      ...track,
      lease,
      answered: true,
      lost: false,
      raced: false,
      sync: track.stale ? track.sync + 1 : track.sync,
      syncing: track.stale || track.syncing,
      lapsed: track.stale ? false : track.lapsed,
    };
  }
  if (!lease.mine) {
    return {
      ...track,
      lease,
      answered: true,
      stale: true,
      // An outdated tab's save could only collide, and having released the lease it raced nobody.
      lost: track.lost || (holds(track.lease) && !track.outdated),
      holder: lease.userId,
      syncing: false,
      raced: false,
      beaten: track.lease === 'free' && !track.outdated ? track.beaten + 1 : track.beaten,
    };
  }
  // The first answer finds the copy the editor has just read; any later one may find it behind,
  // as may a hold that lapsed and was given back, since anyone could have saved meanwhile.
  const before = typeof track.lease === 'object' && track.lease?.mine ? track.lease : null;
  const regained = before !== null && (lease.regained ?? 0) > (before.regained ?? 0);
  const behind = (track.stale && !holds(track.lease)) || regained;
  return {
    ...track,
    lease,
    answered: true,
    // Someone may have held it meanwhile, so a read cut short by a spell with no lease starts again.
    stale: track.stale || regained,
    lost: false,
    raced: false,
    sync: behind ? track.sync + 1 : track.sync,
    syncing: behind || track.syncing,
    lapsed: behind ? regained : track.lapsed,
    claims: track.lease === 'free' ? track.claims + 1 : track.claims,
  };
}

/**
 * Whether an outdated tab gives the lease up; null while it is not outdated. Decided as it turns
 * outdated, so a lease taken over on purpose stays held through answers that say nothing.
 */
export function releaseOutdated(
  previous: boolean | null,
  outdated: boolean,
  lease: LeaseStatus,
): boolean | null {
  if (!outdated) {
    return null;
  }
  if (typeof lease === 'object' && lease !== null && !lease.mine) {
    return true;
  }
  return (
    previous ?? !(typeof lease === 'object' && lease?.mine === true && lease.takenAt !== undefined)
  );
}

export interface EditLeaseOptions {
  lease: LeaseStatus;
  /** The others on the document, which shows whether the previous holder has left it since a takeover. */
  active: ActivePresence[];
  currentUserId?: string;
  isDirty: () => boolean;
  /** Saves a draft's unsaved work at once. */
  flush: () => void;
  reload: (options: DocumentReloadOptions) => Promise<ReloadOutcome>;
  /** Whether the server holds a later version than this tab's document; null when the read failed. */
  hasNewerVersion: () => Promise<boolean | null>;
  /** Puts back the copy the document was loaded at, with no request; false when it could not. */
  revert: () => boolean;
  /** This tab created the document, so nobody else can hold it before the server first answers. */
  createdHere?: boolean;
  /**
   * Told just before a lost race puts back what the tab typed in the last `dirtyMs`, for reporting;
   * what it returns is told whether the revert ran.
   */
  onDiscardingTyping?: (
    event: 'race_revert',
    dirtyMs: number,
  ) => ((reverted: boolean) => void) | void;
}

/**
 * Turns the lease into whether this tab may edit. Nobody holds a document
 * until someone edits it: a tab that only reads never locks anyone out, and
 * the first to type takes the lease.
 *
 * - While someone else holds it, the tab is locked.
 * - Once it is free again the tab reads the latest copy, then opens. Unsaved
 *   work is not read over: the tab opens as it is when nothing was saved
 *   meanwhile, and stays locked as outdated when something was. A read that
 *   is slow or fails opens the tab anyway, and the tab asks again until it
 *   is told whether its copy is current.
 * - A tab that starts editing a free document checks that its copy is the
 *   latest. When it is not, the tab keeps what it typed and locks as outdated.
 * - An outdated tab stays locked as outdated, whoever holds the lease, until a
 *   reload leaves it with nothing unsaved.
 * - A tab that started a moment after someone else did loses the race: what
 *   it typed is put back and it locks. Work older than a moment is kept.
 * - After a takeover the tab first gives the previous holder's editor time to
 *   learn of it and land its last save: the longer wait unless that holder is
 *   known to have left. A tab that loses the lease saves its draft at once, so
 *   the next holder reads those words.
 */
export function useEditLease({
  lease,
  active,
  currentUserId,
  isDirty,
  flush,
  reload,
  hasNewerVersion,
  revert,
  createdHere = false,
  onDiscardingTyping,
}: EditLeaseOptions): EditLease {
  const [track, setTrack] = useState<LeaseTrack>(INITIAL_TRACK);
  const dirty = isDirty();
  let next = track.lease === lease ? track : advanceLease(track, lease);
  // A reload is the only way a locked tab loses its unsaved work, and it reads the latest copy.
  if (next.outdated && !dirty) {
    next = { ...next, outdated: false, outdatedBy: null };
  }
  if (next !== track) {
    setTrack(next);
  }

  const ports = useRef({ isDirty, flush, reload, hasNewerVersion, revert, onDiscardingTyping });
  // Refs may not be written during render; the effects below read the latest callbacks.
  useEffect(() => {
    ports.current = { isDirty, flush, reload, hasNewerVersion, revert, onDiscardingTyping };
  });

  // When the unsaved work began, to tell a lost race from work worth keeping.
  const dirtySince = useRef<number | null>(null);
  useEffect(() => {
    dirtySince.current = dirty ? (dirtySince.current ?? Date.now()) : null;
  }, [dirty]);

  useEffect(() => {
    if (track.lost) {
      ports.current.flush();
    }
  }, [track.lost]);

  // The track as last rendered, for reads that land after it has moved on.
  const latest = useRef(track);
  useEffect(() => {
    latest.current = track;
  });

  const { beaten } = track;
  useEffect(() => {
    const began = dirtySince.current;
    const dirtyMs = began === null ? null : Date.now() - began;
    if (beaten === 0 || dirtyMs === null || dirtyMs > RACE_WINDOW_MS) {
      return;
    }
    const settled = ports.current.onDiscardingTyping?.('race_revert', dirtyMs);
    const reverted = ports.current.revert();
    settled?.(reverted);
    if (!reverted) {
      // Once the tab is unlocked, what it holds is the writer's again.
      const stillLockedByRace = () =>
        latest.current.beaten === beaten &&
        (isOthers(latest.current.lease) || latest.current.lease === 'pending');
      void ports.current.reload({
        source: 'race_fallback',
        discardUnsaved: true,
        onlyIf: stillLockedByRace,
      });
    }
    setTrack((current) => (current.beaten === beaten ? { ...current, raced: true } : current));
  }, [beaten]);

  const holding = useRef(false);
  useEffect(() => {
    holding.current = holds(track.lease);
  });

  const { claims } = track;
  useEffect(() => {
    if (claims === 0) {
      return;
    }
    let superseded = false;
    // What the tab typed is kept: the writer decides whether to reload over it.
    void (async () => {
      let newer: boolean | null;
      try {
        newer = await ports.current.hasNewerVersion();
      } catch {
        newer = null;
      }
      if (newer === false || superseded || !holding.current) {
        return;
      }
      setTrack((current) =>
        current.claims !== claims
          ? current
          : newer
            ? { ...current, outdated: true }
            : { ...current, unchecked: true },
      );
    })();
    return () => {
      superseded = true;
    };
  }, [claims]);

  const held = typeof track.lease === 'object' ? track.lease : null;
  const takenAt = held?.mine ? held.takenAt : undefined;
  // Only a holder no longer on the document is known to have stopped. A heartbeat since can be
  // another of its tabs, and the writer's own other tab is never listed, so neither says it heard.
  const gone =
    currentUserId !== undefined &&
    track.holder !== currentUserId &&
    !active.some((entry) => entry.userId === track.holder);
  // A tab of this browser says so itself, which is how the writer's own other tab is heard from.
  const settled = gone || (held?.mine === true && held.heard === true);
  const { sync, syncing, lapsed } = track;
  const finished = useRef(0);

  useEffect(() => {
    if (!syncing) {
      return;
    }
    const finish = () => {
      if (finished.current === sync) {
        return;
      }
      finished.current = sync;
      void (async () => {
        const port = ports.current;
        // A read given up on is withdrawn: the tab has opened on its copy by then, and a document
        // replaced under a writer is a document they may be about to type into.
        let gaveUp = false;
        const reading = async (): Promise<Check> => {
          if (port.isDirty()) {
            return checked(await port.hasNewerVersion());
          }
          // A reload that lands late is refused once the writer has typed. After its own hold
          // lapsed the tab is often current, and a reload would cost the writer their place;
          // a question that fails tells nothing, so the tab asks again.
          if (lapsed) {
            const newer = await port.hasNewerVersion();
            if (newer !== true) {
              return checked(newer);
            }
          }
          return reloaded(
            await port.reload({ source: lapsed ? 'lapse' : 'catch_up', onlyIf: () => !gaveUp }),
          );
        };
        const answer = reading().catch((): Check => 'unknown');
        let giveUp: ReturnType<typeof setTimeout> | undefined;
        const slow = new Promise<Check>((resolve) => {
          giveUp = setTimeout(() => {
            gaveUp = true;
            resolve('unknown');
          }, CATCH_UP_MS);
        });
        const check = await Promise.race([answer, slow]);
        clearTimeout(giveUp);
        setTrack((current) =>
          current.sync === sync && current.syncing
            ? // With no lease to obey, others may still save, so a later answer reads again.
              // Outdated stays known: a claim's check may have found it while this read was out.
              {
                ...current,
                stale: current.lease === null,
                syncing: false,
                outdated: check === 'outdated' || current.outdated,
                outdatedBy: current.outdated
                  ? current.outdatedBy
                  : check === 'outdated' && lapsed
                    ? 'lapse'
                    : null,
                unchecked: check === 'unknown',
                misses: 0,
                offered: false,
              }
            : current,
        );
      })();
    };
    const wait = takenAt === undefined ? 0 : settled ? TAKEOVER_GRACE_MS : TAKEOVER_MAX_MS;
    const timer = setTimeout(finish, wait);
    return () => clearTimeout(timer);
  }, [sync, syncing, lapsed, takenAt, settled]);

  // A tab that may edit, on a copy nobody has confirmed is current, asks again until it is told.
  // Once a later version is offered to a clean tab, the next ask waits for the writer's first edit.
  const { rechecks, offered, misses } = track;
  const recheck =
    track.unchecked &&
    !track.syncing &&
    !track.outdated &&
    track.lease !== 'pending' &&
    !isOthers(track.lease) &&
    (!offered || dirty);
  useEffect(() => {
    if (!recheck) {
      return;
    }
    let cancelled = false;
    const ask = async (): Promise<Check | 'offered'> => {
      const port = ports.current;
      const newer = checked(await port.hasNewerVersion());
      if (newer !== 'outdated' || port.isDirty() || cancelled) {
        return newer;
      }
      // Offered with the newer-version notice, not given: a document replaced now is one the
      // writer may be about to type into. The offer is a read of its own, and can fail.
      const outcome = await port.reload({ source: 'recheck', onlyIf: () => false });
      if (outcome === 'gone') {
        return 'current';
      }
      if (outcome !== 'withdrawn') {
        return 'unknown';
      }
      return port.isDirty() ? 'outdated' : 'offered';
    };
    const timer = setTimeout(
      () => {
        void (async () => {
          // As slow as the catch-up gives up on, an ask tells nothing and the next is sent.
          let giveUp: ReturnType<typeof setTimeout> | undefined;
          const slow = new Promise<Check>((resolve) => {
            giveUp = setTimeout(() => resolve('unknown'), CATCH_UP_MS);
          });
          const answer = await Promise.race([ask().catch((): Check => 'unknown'), slow]);
          clearTimeout(giveUp);
          if (cancelled) {
            return;
          }
          setTrack((current) => ({
            ...current,
            rechecks: rechecks + 1,
            misses: answer === 'unknown' ? misses + 1 : 0,
            unchecked: answer === 'unknown' || answer === 'offered',
            offered: answer === 'offered',
            outdated: answer === 'outdated' || current.outdated,
            outdatedBy: current.outdated
              ? current.outdatedBy
              : answer === 'outdated'
                ? 'recheck'
                : null,
          }));
        })();
      },
      offered ? 0 : Math.min(RECHECK_MS * 2 ** misses, RECHECK_MAX_MS),
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [recheck, rechecks, offered, misses]);

  // Only a reload ends it, whoever holds the lease meanwhile.
  if (track.outdated) {
    return track.outdatedBy
      ? { locked: true, reason: 'outdated', foundBy: track.outdatedBy }
      : { locked: true, reason: 'outdated' };
  }
  if (track.lease === 'pending') {
    // A new post's first save brings its lease into play mid-sentence; locking then would drop keys.
    return createdHere && !track.answered ? { locked: false } : { locked: true, reason: 'pending' };
  }
  if (track.lease !== null && track.lease !== 'free' && !track.lease.mine) {
    return {
      locked: true,
      reason: 'held',
      userId: track.lease.userId,
      ownTab: track.lease.userId === currentUserId,
      lost: track.lost,
      raced: track.raced,
    };
  }
  if (track.syncing) {
    return takenAt === undefined
      ? { locked: true, reason: 'pending', reading: true }
      : { locked: true, reason: 'taking' };
  }
  return { locked: false };
}
