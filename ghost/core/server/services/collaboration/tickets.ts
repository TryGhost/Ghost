import crypto from 'node:crypto';

/** What a ticket lets its holder do: join one room as one user. */
export interface Ticket {
  userId: string;
  room: string;
}

/**
 * Tickets are how a browser gets into a room. The Admin API hands one to a signed-in
 * user who may edit the post, and the browser shows it to the WebSocket endpoint,
 * which has no session of its own to check.
 *
 * A ticket works once and only for a short time, so one that leaks (a log, a proxy)
 * is worth nothing a moment later, and every reconnection goes back through the
 * Admin API's checks.
 */
export class TicketStore {
  private tickets = new Map<string, Ticket & { expiresAt: number }>();
  private ttlMs: number;
  private now: () => number;

  constructor({ ttlMs, now = Date.now }: { ttlMs: number; now?: () => number }) {
    this.ttlMs = ttlMs;
    this.now = now;
  }

  issue(ticket: Ticket): string {
    this.dropExpired();
    const token = crypto.randomBytes(32).toString('base64url');
    this.tickets.set(token, { ...ticket, expiresAt: this.now() + this.ttlMs });
    return token;
  }

  /**
   * The ticket for a token shown at the door of `room`, or null when there is none,
   * it has expired, or it was issued for another room. Showing a token uses it up
   * whatever the answer.
   */
  redeem(token: string, room: string): Ticket | null {
    const ticket = this.tickets.get(token);
    if (!ticket) {
      return null;
    }
    this.tickets.delete(token);
    if (ticket.expiresAt <= this.now() || ticket.room !== room) {
      return null;
    }
    return { userId: ticket.userId, room: ticket.room };
  }

  clear() {
    this.tickets.clear();
  }

  private dropExpired() {
    const now = this.now();
    for (const [token, ticket] of this.tickets) {
      if (ticket.expiresAt <= now) {
        this.tickets.delete(token);
      }
    }
  }
}
