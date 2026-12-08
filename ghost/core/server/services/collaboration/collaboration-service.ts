import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import errors from '@tryghost/errors';
import tpl from '@tryghost/tpl';
import { TicketStore } from './tickets';
import type { GhostLogger } from '@tryghost/logging';
import type { Hocuspocus } from '@hocuspocus/server';
import type * as Yjs from 'yjs';

/**
 * Lets several staff users edit one draft at the same time.
 *
 * A **room** is the shared document of one post: a Yjs document held in this
 * process, which every browser editing the post is connected to over a WebSocket.
 * The room is built from the post's stored `lexical` when the first person arrives,
 * and from then on it, not any browser, is what the post's body is saved from.
 *
 * A room has a **generation**: a random id made each time the room is built from
 * the database. A browser's copy of the document belongs to one generation and can
 * only join that one, because a document rebuilt from the stored post doesn't merge
 * with copies of the old one: every block would appear twice. When a room ends, its
 * browsers throw their copies away and ask for the new one.
 *
 * Hocuspocus does the syncing. This class decides who may join (tickets), builds and
 * ends rooms, and keeps a room alive for a while after the last person leaves, so
 * that people whose connection dropped come back to the same generation.
 */

const messages = {
  notDraft: 'Only drafts can be edited together.',
  notFound: 'Post not found.',
  formatMismatch:
    'This editor is a different version from the one others are using. Reload Ghost Admin to keep editing with them.',
};

/** The parts of a post a room is built from. */
export interface CollaborationPost {
  id: string;
  status: string;
  lexical: string | null;
  updatedAt: Date;
}

/** How the service reads posts. Saving is added with the save path. */
export interface CollaborationPosts {
  /** The post with this id, or null when there is none or it is not a post. */
  find(id: string): Promise<CollaborationPost | null>;
}

/** The Yjs libraries, which have to be loaded as ES modules; see lib/yjs-libraries.mjs. */
export interface YjsLibraries {
  Y: typeof Yjs;
  Hocuspocus: typeof Hocuspocus;
  crossws: (options: {
    serverOptions?: Record<string, unknown>;
    hooks: Record<string, (...args: never[]) => void>;
  }) => {
    handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): Promise<void>;
    closeAll(code?: number, reason?: string, force?: boolean): void;
  };
}

/** The headless editor functions of @tryghost/kg-card-fields that a room needs. */
export interface DocumentCodec {
  COLLABORATION_FORMAT: string;
  seedDocument(doc: Yjs.Doc, lexical: string): void;
  readDocument(doc: Yjs.Doc, Y: typeof Yjs): unknown;
  withDom<T>(window: unknown, fn: () => T): T;
}

export interface CollaborationLimits {
  /** How long a ticket can be used for after it is issued. */
  ticketTtlMs: number;
  /** How long a room is kept after its last socket closes. */
  lingerMs: number;
  /**
   * How long a socket may stay open. Closing it makes the browser fetch a new
   * ticket, which is the only point at which a session or a role is checked again.
   */
  maxSocketAgeMs: number;
  /** Sockets one user may have open across all rooms. */
  maxSocketsPerUser: number;
  /** The largest WebSocket message accepted, in bytes. */
  maxPayloadBytes: number;
}

export const DEFAULT_LIMITS: CollaborationLimits = {
  ticketTtlMs: 30_000,
  lingerMs: 10 * 60_000,
  maxSocketAgeMs: 6 * 60_000,
  maxSocketsPerUser: 8,
  // a whole post pasted at once is one message; images travel as URLs
  maxPayloadBytes: 2 * 1024 * 1024,
};

export interface CollaborationServiceDeps {
  libraries: YjsLibraries;
  codec: DocumentCodec;
  /** A DOM for reading and writing card HTML, such as a jsdom window. */
  domWindow: unknown;
  posts: CollaborationPosts;
  /** Whether collaboration is switched on for the site. */
  isEnabled: () => boolean;
  /** The origin Ghost Admin is served from. */
  getAdminOrigin: () => string;
  logging: Pick<GhostLogger, 'info' | 'warn'>;
  limits?: Partial<CollaborationLimits>;
}

/** WebSocket close codes the browser can tell apart. 4000-4999 are for applications. */
export const CLOSE_CODES = {
  /** The socket reached its maximum age; connect again with a new ticket. */
  reauthenticate: 4001,
  /** The room has ended; load the post again. */
  roomEnded: 4002,
  /** Ghost is shutting down or restarting. */
  serviceRestart: 1012,
};

/** Why a ticket was not accepted at the socket. The browser sees the string. */
const REFUSALS = {
  ticket: 'invalid-ticket',
  roomEnded: 'room-ended',
  tooManySockets: 'too-many-connections',
};

/** One open WebSocket, as the rest of the service needs to see it. */
interface Socket {
  close(code: number, reason: string): void;
  userId?: string;
}

interface Room {
  postId: string;
  /** The Hocuspocus document name: the post id and the generation. */
  name: string;
  /** Sockets that have joined. */
  sockets: Set<Socket>;
  /** Set once the document has been built from the post. */
  loaded: boolean;
  createdAt: number;
  /** Runs out while nobody is connected; the room is dropped when it fires. */
  lingerTimer: NodeJS.Timeout | null;
  /** A room that has ended lets nobody in and may be unloaded. */
  ended: boolean;
}

/** What Hocuspocus carries with each connection, as its `context`. */
interface ConnectionContext {
  socket: Socket;
  userId?: string;
}

/**
 * What a hook throws to turn a connection away. Hocuspocus sends `reason` to the
 * browser. It is not an error class on purpose: Hocuspocus prints anything thrown
 * that has a message, and a refusal is an everyday answer, not a fault.
 */
class Refusal {
  readonly reason: string;

  constructor(reason: string) {
    this.reason = reason;
  }
}

function refusal(reason: string): Refusal {
  return new Refusal(reason);
}

export class CollaborationService {
  private deps: CollaborationServiceDeps;
  private limits: CollaborationLimits;
  private tickets: TicketStore;
  /** Live rooms by post id. There is at most one per post. */
  private rooms = new Map<string, Room>();
  private sockets = new Set<Socket>();
  private hocuspocus: Hocuspocus | null = null;
  private websockets: ReturnType<YjsLibraries['crossws']> | null = null;

  constructor(deps: CollaborationServiceDeps) {
    this.deps = deps;
    this.limits = { ...DEFAULT_LIMITS, ...deps.limits };
    this.tickets = new TicketStore({ ttlMs: this.limits.ticketTtlMs });
    this.handleUpgrade = this.handleUpgrade.bind(this);
  }

  /** The document format this server shares; a browser has to have the same. */
  get format(): string {
    return this.deps.codec.COLLABORATION_FORMAT;
  }

  start() {
    const { Hocuspocus: HocuspocusClass, crossws } = this.deps.libraries;

    this.hocuspocus = new HocuspocusClass({
      name: 'ghost-collaboration',
      quiet: true,
      onAuthenticate: async ({ token, documentName, context }) =>
        this.admit(token, documentName, context as ConnectionContext),
      connected: async ({ documentName, context }) => {
        this.joined(documentName, (context as ConnectionContext).socket);
      },
      onDisconnect: async ({ documentName, context }) => {
        this.left(documentName, (context as ConnectionContext).socket);
      },
      onLoadDocument: async ({ document, documentName }) => {
        await this.loadRoom(documentName, document);
      },
      beforeUnloadDocument: async ({ documentName }) => {
        // Hocuspocus unloads a document as soon as its last connection closes. A room
        // has to outlive that: the people who were cut off will be back in a moment
        // with copies that only merge with this generation. Throwing keeps it.
        const room = this.roomNamed(documentName);
        if (room && !room.ended) {
          throw refusal('lingering');
        }
      },
      afterUnloadDocument: async ({ documentName }) => {
        const room = this.roomNamed(documentName);
        if (room) {
          this.forget(room);
        }
      },
    });

    const hocuspocus = this.hocuspocus;
    this.websockets = crossws({
      serverOptions: { maxPayload: this.limits.maxPayloadBytes },
      // The same wiring as Hocuspocus's own server (its Server.ts), on Ghost's
      // HTTP server in place of one of its own
      hooks: {
        open: (peer: CrosswsPeer) => {
          const socket: Socket = { close: (code, reason) => peer.close(code, reason) };
          const context: ConnectionContext = { socket };
          const connection = hocuspocus.handleConnection(
            peer.websocket as never,
            peer.request as Request,
            context,
          );
          peer.collaboration = {
            connection,
            socket,
            ageTimer: setTimeout(() => {
              socket.close(CLOSE_CODES.reauthenticate, 'reauthenticate');
            }, this.limits.maxSocketAgeMs),
          };
          this.sockets.add(socket);
          // a pong is a sign of life that Hocuspocus's idle timeout should count
          peer.websocket.on?.('pong', () => connection.touch());
        },
        message: (peer: CrosswsPeer, message: { uint8Array(): Uint8Array }) => {
          peer.collaboration?.connection.handleMessage(message.uint8Array());
        },
        close: (peer: CrosswsPeer, event: { code?: number; reason?: string }) => {
          const state = peer.collaboration;
          if (!state) {
            return;
          }
          clearTimeout(state.ageTimer);
          this.sockets.delete(state.socket);
          state.connection.handleClose({ code: event.code ?? 1005, reason: event.reason ?? '' });
        },
        error: (peer: CrosswsPeer, error: unknown) => {
          // the error may quote a message, so only its kind is logged
          this.deps.logging.warn(
            `Collaboration: socket error (${error instanceof Error ? error.name : 'unknown'})`,
          );
        },
      } as never,
    });
  }

  /**
   * Closes every socket, without waiting. Ghost's HTTP server waits for open
   * connections when it stops, and a WebSocket would keep it waiting.
   */
  closeSockets(code = CLOSE_CODES.serviceRestart, reason = 'service restart') {
    for (const socket of [...this.sockets]) {
      socket.close(code, reason);
    }
  }

  async stop() {
    this.closeSockets();
    for (const room of [...this.rooms.values()]) {
      room.ended = true;
      this.forget(room);
    }
    this.tickets.clear();
    this.websockets = null;
    this.hocuspocus = null;
  }

  /**
   * Issues a ticket for a user to join the room of a post, starting the room's
   * record if the post has none. The caller has checked that the user may edit the
   * post; this checks that the post can be edited together at all.
   */
  async issueTicket({
    userId,
    postId,
    format,
  }: {
    userId: string;
    postId: string;
    format: string;
  }): Promise<{ ticket: string; room: string; expires_in: number }> {
    if (format !== this.format) {
      throw new errors.ConflictError({
        message: tpl(messages.formatMismatch),
        code: 'COLLABORATION_FORMAT_MISMATCH',
      });
    }

    const post = await this.deps.posts.find(postId);
    if (!post) {
      throw new errors.NotFoundError({ message: tpl(messages.notFound) });
    }
    this.assertCanBeShared(post);

    const room = this.rooms.get(postId) ?? this.createRoom(postId);
    return {
      ticket: this.tickets.issue({ userId, room: room.name }),
      room: room.name,
      expires_in: Math.floor(this.limits.ticketTtlMs / 1000),
    };
  }

  /**
   * Takes a WebSocket handshake for the collaboration endpoint. Express never sees
   * this request, so nothing has authenticated it: the checks here and the ticket
   * are all there is.
   */
  handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer) {
    if (!this.websockets || !this.deps.isEnabled()) {
      return reject(socket, 404, 'Not Found');
    }
    // A browser sends its cookies with a WebSocket handshake from any site. The
    // ticket is the credential here, not the cookie, but a page on another site has
    // no business opening this socket either. A request with no Origin is refused.
    if (request.headers.origin !== this.deps.getAdminOrigin()) {
      return reject(socket, 403, 'Forbidden');
    }
    this.websockets.handleUpgrade(request, socket, head).catch(() => {
      socket.destroy();
    });
  }

  /** The number of rooms held, for tests and metrics. */
  get roomCount(): number {
    return this.rooms.size;
  }

  /** The room name a post's current generation has, or null without a room. */
  roomNameFor(postId: string): string | null {
    return this.rooms.get(postId)?.name ?? null;
  }

  /**
   * Ends a post's room: everyone in it is told and disconnected, and the next
   * ticket for the post starts a new generation from the database.
   */
  endRoom(postId: string, reason: string) {
    const room = this.rooms.get(postId);
    if (!room) {
      return;
    }
    room.ended = true;
    this.rooms.delete(postId);
    this.clearLinger(room);

    const document = this.hocuspocus?.documents.get(room.name);
    document?.broadcastStateless(JSON.stringify({ type: 'room-ended', reason }));
    for (const socket of [...room.sockets]) {
      socket.close(CLOSE_CODES.roomEnded, reason);
    }
    // with nobody connected there is no closing socket to trigger the unload
    if (document && room.sockets.size === 0) {
      void this.hocuspocus?.unloadDocument(document);
    }
    this.deps.logging.info(`Collaboration: room for post ${postId} ended (${reason})`);
  }

  private assertCanBeShared(post: CollaborationPost) {
    // A published post's edits go live only when its author says so. A room saves
    // as people type, so it would publish every keystroke.
    if (post.status !== 'draft' || post.lexical === null) {
      throw new errors.ConflictError({
        message: tpl(messages.notDraft),
        code: 'COLLABORATION_NOT_AVAILABLE',
      });
    }
  }

  private createRoom(postId: string): Room {
    this.dropUnusedRooms();
    const generation = crypto.randomBytes(9).toString('base64url');
    const room: Room = {
      postId,
      name: `post.${postId}.${generation}`,
      sockets: new Set(),
      loaded: false,
      createdAt: Date.now(),
      lingerTimer: null,
      ended: false,
    };
    this.rooms.set(postId, room);
    return room;
  }

  /** Rooms that got a ticket and then nobody came: nothing is loaded for them. */
  private dropUnusedRooms() {
    const cutoff = Date.now() - 2 * this.limits.ticketTtlMs;
    for (const room of this.rooms.values()) {
      if (!room.loaded && room.sockets.size === 0 && room.createdAt < cutoff) {
        this.rooms.delete(room.postId);
      }
    }
  }

  private roomNamed(name: string): Room | null {
    for (const room of this.rooms.values()) {
      if (room.name === name) {
        return room;
      }
    }
    return null;
  }

  /** Decides whether a socket that shows a token may join the room it names. */
  private admit(token: string, roomName: string, context: ConnectionContext) {
    const ticket = this.tickets.redeem(token, roomName);
    if (!ticket) {
      throw refusal(REFUSALS.ticket);
    }
    // the ticket may be for a generation that ended after it was issued
    if (!this.roomNamed(roomName)) {
      throw refusal(REFUSALS.roomEnded);
    }
    const open = [...this.sockets].filter((socket) => socket.userId === ticket.userId).length;
    if (open >= this.limits.maxSocketsPerUser) {
      throw refusal(REFUSALS.tooManySockets);
    }
    context.socket.userId = ticket.userId;
    return { userId: ticket.userId };
  }

  private joined(roomName: string, socket: Socket) {
    const room = this.roomNamed(roomName);
    if (!room) {
      // the room ended between the ticket being accepted and the document loading
      socket.close(CLOSE_CODES.roomEnded, 'room-ended');
      return;
    }
    room.sockets.add(socket);
    this.clearLinger(room);
  }

  private left(roomName: string, socket: Socket) {
    const room = this.roomNamed(roomName);
    if (!room) {
      return;
    }
    room.sockets.delete(socket);
    if (room.sockets.size === 0) {
      this.clearLinger(room);
      room.lingerTimer = setTimeout(() => this.lingerExpired(room), this.limits.lingerMs);
      // a waiting room must not keep Ghost from exiting
      room.lingerTimer.unref();
    }
  }

  private clearLinger(room: Room) {
    if (room.lingerTimer) {
      clearTimeout(room.lingerTimer);
      room.lingerTimer = null;
    }
  }

  /** Nobody came back: the room is dropped, and the next visit builds a new one. */
  private lingerExpired(room: Room) {
    room.lingerTimer = null;
    if (room.sockets.size > 0 || room.ended) {
      return;
    }
    room.ended = true;
    const document = this.hocuspocus?.documents.get(room.name);
    if (document) {
      void this.hocuspocus?.unloadDocument(document);
    } else {
      this.forget(room);
    }
  }

  private forget(room: Room) {
    this.clearLinger(room);
    if (this.rooms.get(room.postId) === room) {
      this.rooms.delete(room.postId);
    }
  }

  /** Builds a room's document from its post. Hocuspocus calls this once per room. */
  private async loadRoom(roomName: string, document: Yjs.Doc) {
    const room = this.roomNamed(roomName);
    if (!room) {
      throw refusal(REFUSALS.roomEnded);
    }
    const post = await this.deps.posts.find(room.postId);
    if (!post) {
      this.forget(room);
      throw refusal(REFUSALS.roomEnded);
    }
    try {
      this.assertCanBeShared(post);
    } catch {
      this.forget(room);
      throw refusal(REFUSALS.roomEnded);
    }
    const { codec, domWindow } = this.deps;
    codec.withDom(domWindow, () => codec.seedDocument(document, post.lexical as string));
    room.loaded = true;
  }
}

/** The parts of a crossws peer used here, plus what this service hangs on it. */
interface CrosswsPeer {
  websocket: { on?: (event: string, listener: () => void) => void };
  request: unknown;
  close(code?: number, reason?: string): void;
  collaboration?: {
    connection: {
      handleMessage(data: Uint8Array): void;
      handleClose(event: { code: number; reason: string }): void;
      touch(): void;
    };
    socket: Socket;
    ageTimer: NodeJS.Timeout;
  };
}

/** Answers a handshake that isn't going to become a WebSocket, and hangs up. */
function reject(socket: Duplex, status: number, text: string) {
  socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}
