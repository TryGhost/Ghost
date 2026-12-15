import { z } from 'zod';
import { InternalServerError, ValidationError } from '@tryghost/errors';
import {
  RESOURCE_TYPES,
  decodeMember,
  documentOf,
  encodeMember,
  type PresenceStore,
  type ResourceType,
} from './presence-store';

const objectId = z.string().regex(/^[a-f0-9]{24}$/i);
const resourceSchema = z.object({ id: objectId, type: z.enum(RESOURCE_TYPES) }).strict();
/** Chosen by the client for one editor tab. No colon: that separates the parts of a member. */
const tabId = z.string().regex(/^[a-z0-9-]{8,36}$/i);
const pollSchema = z
  .object({
    resources: z.array(resourceSchema).max(50).default([]),
    editing: resourceSchema.optional(),
    tab: tabId.optional(),
    /** `hold` holds the edited document if nobody does, `take` whoever does, and `watch` only asks. */
    lease: z.enum(['hold', 'take', 'watch']).optional(),
  })
  .strict()
  .refine((value) => !value.lease || value.editing, {
    path: ['lease'],
    message: 'A lease needs the document being edited',
  })
  // Without one, a user's tabs are a single member and would each be told the lease is theirs.
  .refine((value) => !value.lease || value.tab, {
    path: ['tab'],
    message: 'A lease needs the tab that asks for it',
  });
const leaveSchema = z.object({ resource: resourceSchema, tab: tabId.optional() }).strict();

export interface ActivePresence {
  userId: string;
  resourceId: string;
  resourceType: ResourceType;
  ts: number;
}

export interface PresenceLease {
  /** The user whose tab may edit the document now. */
  userId: string;
  /** Whether that tab is the caller's. False for the caller's other tabs. */
  mine: boolean;
}

export interface PollResult {
  active: ActivePresence[];
  /** Present when the caller asked about the lease on the document it is editing; null while nobody holds it. */
  lease?: PresenceLease | null;
  serverTime: number;
}

export interface PresenceMetrics {
  metric(name: string, value: Record<string, unknown>): void;
}

/** What a lease request did, recorded on each poll that asked about the lease. */
export type LeaseResult =
  /** `hold`: the caller's tab now holds a document that was free, or whose holder had lapsed or let go. */
  | 'acquired'
  /** `hold` or `take`: the caller's tab already held the document and still does. */
  | 'renewed'
  /** `hold`, or a `take` that another tab's take overtook: someone else holds the document. */
  | 'held-by-other-user'
  | 'held-by-own-tab'
  /** `take`: nobody held the document. */
  | 'took'
  | 'took-from-other-user'
  | 'took-from-own-tab'
  /** `hold` or `take` that left nobody holding the document, as when the caller's claim was dropped twice. */
  | 'unheld'
  /** `watch`: the caller's tab gave up a hold it still had. */
  | 'released'
  /** `watch`: the caller's tab held nothing, or its hold had already gone. */
  | 'watched';

export interface EditorPresenceServiceOptions {
  store: PresenceStore;
  metrics?: PresenceMetrics;
  /** Whether the `editorLeaseV2` Labs flag is on, recorded on each poll to tell sites with the lease from sites without. */
  leaseFlag?: () => boolean;
  now?: () => number;
  /** Heartbeats newer than this are reported as active. */
  activeWindowMs?: number;
  /** A tab keeps a document while it last asked for the lease within this long. */
  leaseWindowMs?: number;
  /** Members older than this are dropped from the store. */
  retentionMs?: number;
  storeTimeoutMs?: number;
}

export const DEFAULT_ACTIVE_WINDOW_MS = 60_000;
/** Longer than the active window: a hidden tab's timers slow to one a minute, and it must not lose its place. */
export const DEFAULT_LEASE_WINDOW_MS = 150_000;
export const DEFAULT_RETENTION_MS = DEFAULT_LEASE_WINDOW_MS;
/** A retention below the lease window would expire the lease key under a hold that had not lapsed. */
export const MIN_RETENTION_MS = DEFAULT_LEASE_WINDOW_MS;
/** A store call past this answers 503; ioredis has no deadline of its own on a stalled connection. */
export const DEFAULT_STORE_TIMEOUT_MS = 2_000;

/** The `ttl` (seconds) on the `cache:presence` adapter, or the default when absent or invalid. */
export function resolveRetentionMs(ttlSeconds: unknown): number {
  if (typeof ttlSeconds !== 'number' || !Number.isFinite(ttlSeconds) || ttlSeconds <= 0) {
    return DEFAULT_RETENTION_MS;
  }
  return Math.max(MIN_RETENTION_MS, Math.round(ttlSeconds * 1000));
}

type StoreOperation = 'touch' | 'read' | 'remove' | 'hold' | 'holders' | 'release';

function failureReason(error: unknown): string {
  const details = error as { code?: unknown; name?: unknown; message?: unknown };
  const message = typeof details.message === 'string' ? details.message : '';
  if (message.startsWith('NOPERM')) {
    return 'noperm';
  }
  // ioredis rejects at once with this message while disconnected and enableOfflineQueue is off.
  if (message.includes('enableOfflineQueue')) {
    return 'offline';
  }
  if (typeof details.code === 'string') {
    return details.code;
  }
  // Redis replies such as READONLY, LOADING or WRONGTYPE arrive as a ReplyError with no code.
  if (details.name === 'ReplyError' && message) {
    return message.split(' ')[0].toLowerCase();
  }
  return typeof details.name === 'string' ? details.name : 'Error';
}

function withDeadline<T>(run: () => Promise<T>, ms: number): Promise<T> {
  // Started before the timer: a store that throws synchronously must not leave one armed.
  const pending = run();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(
        new InternalServerError({
          message: `Presence store did not answer within ${ms}ms`,
          code: 'timeout',
        }),
      );
    }, ms);
  });
  return Promise.race([pending, deadline]).finally(() => clearTimeout(timer));
}

function isFor(member: string, resource: { id: string; type: ResourceType }): boolean {
  const decoded = decodeMember(member);
  return decoded?.type === resource.type && decoded.resourceId === resource.id;
}

function sameUser(member: string, other: string): boolean {
  const userId = decodeMember(member)?.userId;
  return userId !== undefined && userId === decodeMember(other)?.userId;
}

/** `holder` is the member holding the caller's document once the hold is done, `previous` the one before it. */
function holdResult(
  caller: string,
  take: boolean,
  previous: string | null,
  holder: string | undefined,
): LeaseResult {
  if (holder === undefined) {
    return 'unheld';
  }
  if (holder !== caller) {
    return sameUser(holder, caller) ? 'held-by-own-tab' : 'held-by-other-user';
  }
  if (previous === caller) {
    return 'renewed';
  }
  if (previous === null) {
    return take ? 'took' : 'acquired';
  }
  if (!take) {
    return 'acquired';
  }
  return sameUser(previous, caller) ? 'took-from-own-tab' : 'took-from-other-user';
}

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new ValidationError({
      message: 'Invalid presence request',
      context: result.error.issues
        .map((issue) =>
          issue.path.length > 0 ? `${issue.path.join('.')}: ${issue.message}` : issue.message,
        )
        .join('; '),
    });
  }
  return result.data;
}

export class EditorPresenceService {
  private readonly store: PresenceStore;
  private readonly metrics?: PresenceMetrics;
  private readonly leaseFlag?: () => boolean;
  private readonly now: () => number;
  private readonly activeWindowMs: number;
  private readonly leaseWindowMs: number;
  private readonly retentionMs: number;
  private readonly storeTimeoutMs: number;

  constructor(options: EditorPresenceServiceOptions) {
    this.store = options.store;
    this.now = options.now ?? Date.now;
    this.metrics = options.metrics;
    this.leaseFlag = options.leaseFlag;
    this.activeWindowMs = options.activeWindowMs ?? DEFAULT_ACTIVE_WINDOW_MS;
    this.leaseWindowMs = options.leaseWindowMs ?? DEFAULT_LEASE_WINDOW_MS;
    this.retentionMs = options.retentionMs ?? DEFAULT_RETENTION_MS;
    this.storeTimeoutMs = options.storeTimeoutMs ?? DEFAULT_STORE_TIMEOUT_MS;
  }

  get storeKind(): PresenceStore['kind'] {
    return this.store.kind;
  }

  /**
   * Record that `userId` has `editing` open, then return everyone else active on
   * the requested resources. Callers see only the ids they asked about. `tab`
   * keeps each of the caller's editor tabs as its own member, so closing one
   * does not clear the others. With `lease`, the answer also names the user
   * whose tab holds the document.
   */
  async poll(userId: string, input: unknown): Promise<PollResult> {
    const { resources, editing, tab, lease } = parse(pollSchema, input);
    const now = this.now();

    const requested = new Set(resources.map((resource) => resource.id));
    if (editing) {
      requested.add(editing.id);
    }
    if (requested.size === 0) {
      return { active: [], serverTime: now };
    }

    const started = performance.now();
    const measured = {
      write: Boolean(editing),
      lease: lease ?? 'none',
      ...(this.leaseFlag ? { leaseFlag: this.leaseFlag() } : {}),
    };
    try {
      const caller =
        editing && encodeMember({ type: editing.type, resourceId: editing.id, userId, tab });
      if (caller) {
        await this.fromStore('touch', () => this.store.touch(caller, now, this.retentionMs));
      }
      const answer = caller && lease ? await this.lease(caller, lease, now) : undefined;
      const stored = await this.fromStore('read', () => this.store.read(now - this.activeWindowMs));
      const holder = editing && answer?.holders.find((member) => isFor(member, editing));
      const who = holder ? decodeMember(holder) : null;
      const held = who ? { userId: who.userId, mine: holder === caller } : null;
      const elapsed = performance.now() - started;

      // A user with the document open in several tabs is reported once, with the latest heartbeat.
      const activeSince = now - this.activeWindowMs;
      const latest = new Map<string, ActivePresence>();
      for (const { member, ts } of stored) {
        const decoded = decodeMember(member);
        if (
          ts < activeSince ||
          !decoded ||
          decoded.userId === userId ||
          !requested.has(decoded.resourceId)
        ) {
          continue;
        }
        const key = `${decoded.resourceId}:${decoded.userId}`;
        const seen = latest.get(key);
        if (!seen || ts > seen.ts) {
          latest.set(key, {
            userId: decoded.userId,
            resourceId: decoded.resourceId,
            resourceType: decoded.type,
            ts,
          });
        }
      }
      const active = [...latest.values()];
      this.record('presence-poll', elapsed, {
        outcome: 'ok',
        ...measured,
        ...(answer ? { leaseResult: answer.result } : {}),
        ...(editing
          ? { others: active.filter(({ resourceId }) => resourceId === editing.id).length }
          : {}),
      });
      return {
        active,
        ...(answer ? { lease: held } : {}),
        serverTime: now,
      };
    } catch (error) {
      this.record('presence-poll', performance.now() - started, { outcome: 'error', ...measured });
      throw error;
    }
  }

  /**
   * Answers the member holding each document. `hold` holds the caller's if
   * nobody does and `take` holds it whoever does. `watch` only reads, after
   * giving up any hold the caller had, so a tab that stopped editing is never
   * left holding its document.
   */
  private async lease(
    caller: string,
    mode: 'hold' | 'take' | 'watch',
    now: number,
  ): Promise<{ holders: string[]; result: LeaseResult }> {
    const since = now - this.leaseWindowMs;
    if (mode !== 'watch') {
      const time = { now, since, retentionMs: this.retentionMs };
      const take = mode === 'take';
      const { holders, previous } = await this.fromStore('hold', () =>
        this.store.hold(caller, time, take),
      );
      const holder = holders.find((member) => documentOf(member) === documentOf(caller));
      return { holders, result: holdResult(caller, take, previous, holder) };
    }
    const holders = await this.fromStore('holders', () => this.store.holders(since));
    if (!holders.includes(caller)) {
      return { holders, result: 'watched' };
    }
    const released = await this.fromStore('release', () => this.store.release(caller, since));
    // Read again: what was read before giving it up may not be who holds it now.
    return {
      holders: await this.fromStore('holders', () => this.store.holders(since)),
      result: released ? 'released' : 'watched',
    };
  }

  async leave(userId: string, input: unknown): Promise<void> {
    const { resource, tab } = parse(leaveSchema, input);
    const started = performance.now();
    const measured = this.leaseFlag ? { leaseFlag: this.leaseFlag() } : {};
    const since = this.now() - this.leaseWindowMs;
    try {
      const released = await this.fromStore('remove', () =>
        this.store.remove(
          encodeMember({ type: resource.type, resourceId: resource.id, userId, tab }),
          since,
        ),
      );
      this.record('presence-leave', performance.now() - started, {
        outcome: 'ok',
        released,
        ...measured,
      });
    } catch (error) {
      this.record('presence-leave', performance.now() - started, { outcome: 'error', ...measured });
      throw error;
    }
  }

  /** A store failure is a 503, never a 500: editing does not depend on presence and clients back off. */
  private async fromStore<T>(operation: StoreOperation, run: () => Promise<T>): Promise<T> {
    try {
      return await withDeadline(run, this.storeTimeoutMs);
    } catch (error) {
      this.metrics?.metric('presence-degraded', {
        feature: 'presence',
        store: this.store.kind,
        operation,
        reason: failureReason(error),
      });
      throw new InternalServerError({
        statusCode: 503,
        errorType: 'ServiceUnavailableError',
        level: 'normal',
        message: 'Presence is temporarily unavailable',
        // Set here so the store's own code (a socket error, `timeout`) stays out of the response.
        code: 'PRESENCE_UNAVAILABLE',
        err: error instanceof Error ? error : undefined,
      });
    }
  }

  private record(name: string, durationMs: number, extra: Record<string, unknown>): void {
    this.metrics?.metric(name, {
      feature: 'presence',
      store: this.store.kind,
      value: durationMs,
      ...extra,
    });
  }
}
