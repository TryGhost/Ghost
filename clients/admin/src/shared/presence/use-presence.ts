import { useCallback, useEffect, useRef, useState } from 'react';
import { dequal } from 'dequal';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import { APIError, SessionExpiredError } from '@tryghost/admin-x-framework/errors';
import { presenceTabId, usePresenceApi } from '@tryghost/admin-x-framework/api/presence';
import {
  ACTIVE_INTERVAL_MS,
  MAX_BACKOFF_MS,
  startActivityPoller,
  type ActivityPoller,
} from './activity-poller';
import { openLeaseChannel } from './lease-channel';
import { mergeActive, type LivePresence } from './merge-active';
import {
  parsePresenceResponse,
  type ActivePresence,
  type PresenceLease,
  type PresenceResource,
} from './presence-api';

const EMPTY: ActivePresence[] = [];

/** What this tab's polls last saw, kept across screens. */
let recent: LivePresence[] = [];
/** Until when the server refuses this user's polls; a screen's new poller waits for it too. */
let refusedUntil = 0;

/** Whether a recent poll from any screen in this tab saw someone else on `resource`. */
export function seenOthersOn(resource: PresenceResource): boolean {
  const now = Date.now();
  return recent.some(
    ({ entry, expiresAt }) =>
      expiresAt > now && entry.resourceType === resource.type && entry.resourceId === resource.id,
  );
}

/** No answer this long after asking opens the editor for editing rather than wait on presence. */
export const LEASE_PENDING_MS = 5_000;
/** An answer this old, with every poll since failing, is dropped: a broken endpoint must not hold the editor shut. */
export const LEASE_STALE_MS = 60_000;
/** The server lets a lease go when its holder has not asked for this long (Core's lease window). */
export const LEASE_WINDOW_MS = 150_000;

/**
 * Who may edit the document. `pending` until the server has answered, `free`
 * while nobody holds it, `null` when the server keeps no lease for this client
 * (not asked for, an older server, or presence failing), otherwise the holder.
 * `takenAt` is the server time at which this tab took the lease over, while it
 * still holds it, and `heard` that the tab it was taken from has said it knows.
 * `regained` counts the times this tab's hold lapsed between two answers and the
 * server gave it the lease again, so someone else may have saved meanwhile.
 */
export type LeaseStatus =
  | (PresenceLease & { takenAt?: number; heard?: boolean; regained?: number })
  | 'pending'
  | 'free'
  | null;

/** Why the lease stopped being kept: no first answer, answers stopped, no endpoint, or no lease field. */
export type FailOpenReason = 'first_answer' | 'stale' | 'unsupported' | 'lease_field_422';

/** Told how the lease is kept, for reporting. Never changes what the poller does. */
export interface LeaseObserver {
  /** Each lease poll's HTTP status; 0 when nothing answered. */
  polled: (status: number) => void;
  /** The lease reads as none from here on, so the editor opens for editing. */
  failedOpen: (reason: FailOpenReason) => void;
}

export interface PresenceOptions {
  /** Follow the lease on the document this tab is editing. */
  lease?: boolean;
  /** The tab has work of its own, so it asks for the lease rather than only watching who holds it. */
  wantsLease?: boolean;
  /** The tab cannot edit for now, so it only watches, and gives the lease up if it holds it. */
  releaseLease?: boolean;
  observer?: LeaseObserver;
}

/** The wait a 429 asks for; Retry-After is in seconds, and may be missing when the header is not exposed. */
function retryAfterMs(response: Response): number {
  const seconds = Number(response.headers.get('retry-after'));
  return Number.isFinite(seconds) && seconds > 0
    ? Math.min(Math.max(seconds * 1000, 1000), MAX_BACKOFF_MS)
    : ACTIVE_INTERVAL_MS;
}

/** The Labs flag; an older backend without the endpoint answers 404 and polling stops. */
export function usePresenceEnabled(): boolean {
  return useFeatureFlag('editorPresencePolling');
}

/**
 * Poll presence for `resources` while the tab is visible and, when `editing`
 * is set, record this user on that resource with every poll. Returns other
 * users active on the requested resources; the server never returns the caller.
 * With `lease`, the tab also learns who holds the edited document and keeps
 * polling while hidden so it does not lose the lease. It only watches until it
 * `wantsLease`; from then, and for as long as it holds the lease, it asks for it,
 * unless it says to `releaseLease`.
 */
export function usePresence(
  resources: PresenceResource[],
  editing?: PresenceResource,
  options: PresenceOptions = {},
): { active: ActivePresence[]; lease: LeaseStatus; takeOver: () => void } {
  const enabled = usePresenceEnabled();
  const api = usePresenceApi();
  const [active, setActive] = useState<ActivePresence[]>(EMPTY);
  const [answer, setAnswer] = useState<{ key: string; lease: LeaseStatus } | null>(null);
  const resourceKey = JSON.stringify(resources);
  const editingId = editing?.id;
  const editingType = editing?.type;
  const leaseKey =
    enabled && options.lease && editingId && editingType ? `${editingType}:${editingId}` : null;
  const takeRef = useRef(false);
  const wantsRef = useRef(false);
  const releaseRef = useRef(false);
  const holdingRef = useRef(false);
  const pollerRef = useRef<ActivityPoller | undefined>(undefined);
  const resourcesRef = useRef(resources);
  // Refs may not be written during render; the poller reads the latest window at poll time.
  useEffect(() => {
    resourcesRef.current = resources;
  });
  const startRef = useRef<(() => void) | undefined>(undefined);
  const observerRef = useRef(options.observer);
  useEffect(() => {
    observerRef.current = options.observer;
  });

  // Before the polling effect, so the first poll already knows. The claim goes
  // out with the first edit, not with the next poll due.
  const wantsLease = options.wantsLease ?? false;
  const releaseLease = options.releaseLease ?? false;
  useEffect(() => {
    wantsRef.current = wantsLease;
    releaseRef.current = releaseLease;
    // A hold still in flight is followed by the release.
    if (releaseLease || (wantsLease && !holdingRef.current)) {
      pollerRef.current?.pollNow();
    }
  }, [wantsLease, releaseLease]);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const current = editingId && editingType ? { id: editingId, type: editingType } : undefined;
    let expire: ReturnType<typeof setTimeout> | undefined;
    let live: LivePresence[] = [];
    const update = (next: ActivePresence[]) =>
      setActive((previous) => (dequal(previous, next) ? previous : next));
    const clear = () => {
      clearTimeout(expire);
      live = [];
      update(EMPTY);
    };
    const refresh = () => {
      clearTimeout(expire);
      live = live.filter(({ expiresAt }) => expiresAt > Date.now());
      update(live.map(({ entry }) => entry));
      if (live.length > 0) {
        expire = setTimeout(
          refresh,
          Math.max(1, Math.min(...live.map(({ expiresAt }) => expiresAt - Date.now()))),
        );
      }
    };
    takeRef.current = false;
    holdingRef.current = false;
    let leaseSupported = true;
    let leaseAnswered = false;
    let takenAt: number | undefined;
    let heard = false;
    let regained = 0;
    // When the last answered poll asked, which bounds when the server last saw this tab's hold.
    let answeredAskAt = 0;
    // The tab that says it took the lease from this one, answered once this tab's own poll agrees.
    let taker: string | undefined;
    const self = presenceTabId();
    let failOpen: ReturnType<typeof setTimeout> | undefined;
    // A poll that outlives this effect, its editor closed or its lease key changed, reports nothing.
    let alive = true;
    const answerWith = (lease: LeaseStatus) => {
      if (leaseKey) {
        setAnswer((previous) =>
          previous?.key === leaseKey && dequal(previous.lease, lease)
            ? previous
            : { key: leaseKey, lease },
        );
      }
    };
    const disarm = () => {
      clearTimeout(failOpen);
      failOpen = undefined;
    };
    // A lease that comes back after none, or after idleness, is held, not taken over.
    const forgetTakeover = () => {
      takenAt = undefined;
      heard = false;
    };
    const armFailOpen = () => {
      failOpen ??= setTimeout(
        () => {
          failOpen = undefined;
          forgetTakeover();
          answerWith(null);
          observerRef.current?.failedOpen(leaseAnswered ? 'stale' : 'first_answer');
        },
        leaseAnswered ? LEASE_STALE_MS : LEASE_PENDING_MS,
      );
    };
    if (leaseKey) {
      armFailOpen();
    }
    let poller: ActivityPoller | undefined;
    // The server tells a tab it lost the lease only at its next poll. Another tab of
    // this browser says so at once, and hears back when this one has learned it.
    const channel = leaseKey
      ? openLeaseChannel((signal) => {
          if (signal.lease !== leaseKey) {
            return;
          }
          if (signal.type === 'taken') {
            taker = signal.from;
            poller?.pollNow();
          } else if (signal.to === self && takenAt !== undefined) {
            heard = true;
            setAnswer((previous) =>
              previous?.key === leaseKey &&
              typeof previous.lease === 'object' &&
              previous.lease?.mine
                ? { key: leaseKey, lease: { ...previous.lease, heard: true } }
                : previous,
            );
          }
        })
      : null;
    const start = () => {
      if (poller || resourcesRef.current.length === 0) {
        return;
      }
      poller = startActivityPoller({
        keepAliveWhileHidden: leaseKey !== null,
        onHeld() {
          if (leaseKey && leaseSupported) {
            armFailOpen();
          }
        },
        onPause(reason) {
          clear();
          if (current && reason !== 'unsupported') {
            api.leave(current);
          }
          if (leaseKey && reason !== 'disposed') {
            // Leaving gave the lease up, so the answer no longer holds until the next poll.
            disarm();
            // A page restored from the back/forward cache may still be in its takeover's wait.
            if (reason !== 'hidden') {
              forgetTakeover();
            }
            leaseAnswered = false;
            holdingRef.current = false;
            // A server that keeps no lease never answers about one, so there is nothing to wait for.
            answerWith(reason === 'unsupported' || !leaseSupported ? null : 'pending');
            if (reason === 'unsupported' && leaseSupported) {
              observerRef.current?.failedOpen('unsupported');
            }
          }
        },
        async poll(isCurrent) {
          const window = resourcesRef.current;
          if (window.length === 0) {
            return undefined;
          }
          const waitLeft = refusedUntil - Date.now();
          // Longer than any wait asked for, the clock was set back.
          if (waitLeft > MAX_BACKOFF_MS) {
            refusedUntil = 0;
          } else if (waitLeft > 0) {
            if (leaseKey && leaseSupported && isCurrent()) {
              // Refused in advance, so a fail-open that follows reads as a rate limit, not a hang.
              observerRef.current?.polled(429);
              armFailOpen();
            }
            return { retryAfterMs: waitLeft };
          }
          const asking = takeRef.current
            ? 'take'
            : !releaseRef.current && (holdingRef.current || wantsRef.current)
              ? 'hold'
              : 'watch';
          const mode = leaseKey && leaseSupported ? asking : undefined;
          const askedAt = Date.now();
          try {
            let raw: unknown;
            try {
              raw = await api.poll(window, current, mode);
            } catch (error) {
              // An older server refuses the field it does not know. Presence itself still works there.
              if (!mode || !(error instanceof APIError) || error.response?.status !== 422) {
                throw error;
              }
              leaseSupported = false;
              if (alive) {
                disarm();
                answerWith(null);
                observerRef.current?.polled(422);
                observerRef.current?.failedOpen('lease_field_422');
              }
              raw = await api.poll(window, current);
            }
            refusedUntil = 0;
            const response = parsePresenceResponse(raw);
            if (mode && leaseSupported && alive) {
              observerRef.current?.polled(200);
            }
            if (isCurrent()) {
              live = mergeActive(live, response, window, Date.now());
              recent = mergeActive(recent, response, window, Date.now());
              refresh();
              if (mode && leaseSupported) {
                disarm();
                leaseAnswered = true;
                if (mode === 'take') {
                  takeRef.current = false;
                  takenAt = response.serverTime;
                  heard = false;
                }
                if (!response.lease?.mine) {
                  takenAt = undefined;
                  heard = false;
                }
                const held = holdingRef.current;
                holdingRef.current = response.lease?.mine ?? false;
                // Polls that stopped longer than the window let the lease go, as a sleeping laptop's do.
                // An answer that took that long itself, sent before a sleep, says nothing of when.
                const answeredAt = Date.now();
                if (answeredAt - askedAt <= LEASE_WINDOW_MS) {
                  if (held && holdingRef.current && answeredAt - answeredAskAt > LEASE_WINDOW_MS) {
                    regained += 1;
                    forgetTakeover();
                  }
                  answeredAskAt = askedAt;
                }
                if (leaseKey && mode === 'take' && holdingRef.current) {
                  channel?.post({ type: 'taken', lease: leaseKey, from: self });
                }
                // Only the tab that held the lease and now reads that it does not has heard. One
                // still told it holds it asked before the takeover landed, and waits for its next answer.
                if (leaseKey && taker && !(held && holdingRef.current)) {
                  if (held) {
                    channel?.post({ type: 'heard', lease: leaseKey, from: self, to: taker });
                  }
                  taker = undefined;
                }
                if (response.lease) {
                  answerWith({
                    ...response.lease,
                    ...(takenAt === undefined ? {} : { takenAt }),
                    ...(heard ? { heard } : {}),
                    ...(response.lease.mine && regained > 0 ? { regained } : {}),
                  });
                } else {
                  answerWith(response.lease === null ? 'free' : null);
                }
              }
            }
            return true;
          } catch (error) {
            if (mode && leaseSupported && alive) {
              observerRef.current?.polled(
                error instanceof APIError ? (error.response?.status ?? 0) : 0,
              );
            }
            // An expired session is a 403 too, and clears once the editor's re-auth dialog succeeds.
            if (
              error instanceof APIError &&
              !(error instanceof SessionExpiredError) &&
              [403, 404].includes(error.response?.status ?? 0)
            ) {
              return false;
            }
            // Too many polls from this user's tabs. What the last answer showed stays until it expires.
            const refused = error instanceof APIError ? error.response : undefined;
            if (refused?.status === 429) {
              if (leaseKey && leaseSupported && isCurrent()) {
                armFailOpen();
              }
              const wait = retryAfterMs(refused);
              refusedUntil = Date.now() + wait;
              return { retryAfterMs: wait };
            }
            if (isCurrent()) {
              clear();
            }
            // A pause already answered for this tab; a late failure must not answer again.
            if (leaseKey && leaseSupported && isCurrent()) {
              armFailOpen();
            }
            throw error;
          }
        },
      });
      pollerRef.current = poller;
    };
    startRef.current = start;
    start();
    return () => {
      alive = false;
      startRef.current = undefined;
      pollerRef.current = undefined;
      poller?.stop();
      channel?.close();
      clearTimeout(expire);
      disarm();
    };
  }, [enabled, api, editingId, editingType, leaseKey]);

  const takeOver = useCallback(() => {
    takeRef.current = true;
    pollerRef.current?.pollNow();
  }, []);

  // Rows can appear after mount; scrolling must not restart a running poller.
  useEffect(() => {
    startRef.current?.();
  }, [resourceKey]);

  const lease: LeaseStatus = !leaseKey ? null : answer?.key === leaseKey ? answer.lease : 'pending';
  return { active: enabled ? active : EMPTY, lease, takeOver };
}
