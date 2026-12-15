import {
  documentOf,
  type HoldResult,
  type LeaseTime,
  type PresenceStore,
  type StoredPresence,
} from './presence-store';

export class MemoryPresenceStore implements PresenceStore {
  readonly kind = 'memory';
  private readonly entries = new Map<string, number>();
  /** By document. */
  private readonly holds = new Map<string, { member: string; renewed: number }>();

  async touch(member: string, now: number, retentionMs: number): Promise<void> {
    const current = this.entries.get(member);
    if (current === undefined || current < now) {
      this.entries.set(member, now);
    }
    const cutoff = now - retentionMs;
    for (const [key, ts] of this.entries) {
      if (ts < cutoff) {
        this.entries.delete(key);
      }
    }
  }

  async read(since: number): Promise<StoredPresence[]> {
    const result: StoredPresence[] = [];
    for (const [member, ts] of this.entries) {
      if (ts >= since) {
        result.push({ member, ts });
      }
    }
    return result;
  }

  async remove(member: string, since: number): Promise<boolean> {
    this.entries.delete(member);
    return this.release(member, since);
  }

  async hold(member: string, { now, since }: LeaseTime, take = false): Promise<HoldResult> {
    const document = documentOf(member);
    const held = this.holds.get(document);
    const previous = held && held.renewed >= since ? held.member : null;
    if (take || previous === null || previous === member) {
      this.holds.set(document, { member, renewed: now });
    }
    return { holders: await this.holders(since), previous };
  }

  async holders(since: number): Promise<string[]> {
    return [...this.holds.values()]
      .filter(({ renewed }) => renewed >= since)
      .map(({ member }) => member);
  }

  async release(member: string, since: number): Promise<boolean> {
    const document = documentOf(member);
    const held = this.holds.get(document);
    if (held?.member !== member) {
      return false;
    }
    this.holds.delete(document);
    return held.renewed >= since;
  }

  get size(): number {
    return this.entries.size;
  }
}
