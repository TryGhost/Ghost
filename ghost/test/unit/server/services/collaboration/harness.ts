import { EventEmitter } from 'node:events';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import errors from '@tryghost/errors';
import { JSDOM } from 'jsdom';
import * as Y from 'yjs';
import * as codec from '@tryghost/kg-card-fields';
import { createLoggingFake } from '../../../../utils/logging-utils';
import {
  createCollaborationClient,
  until,
  type Client,
} from '../../../../utils/collaboration-client';
import {
  CollaborationService,
  type CollaborationLimits,
  type CollaborationPost,
  type YjsLibraries,
} from '../../../../../core/server/services/collaboration/collaboration-service';

export const ADMIN_ORIGIN = 'http://admin.ghost.test';

const { window } = new JSDOM();

export { until };
export type { Client };

/** A stored post body with one paragraph and one callout. */
export function storedBody(text = 'Stored paragraph'): string {
  return JSON.stringify({
    root: {
      children: [
        {
          children: [
            {
              detail: 0,
              format: 0,
              mode: 'normal',
              style: '',
              text,
              type: 'extended-text',
              version: 1,
            },
          ],
          direction: null,
          format: '',
          indent: 0,
          type: 'paragraph',
          version: 1,
        },
        {
          type: 'callout',
          version: 1,
          calloutText: '<p><span style="white-space: pre-wrap;">Stored callout</span></p>',
          calloutEmoji: '💡',
          backgroundColor: 'blue',
        },
      ],
      direction: null,
      format: '',
      indent: 0,
      type: 'root',
      version: 1,
    },
  });
}

/** The text of the first paragraph of a saved body. */
export function firstParagraphText(lexical: unknown): string {
  const body = (typeof lexical === 'string' ? JSON.parse(lexical) : lexical) as {
    root: { children: Array<{ children?: Array<{ text?: string }> }> };
  };
  return (body.root.children[0].children ?? []).map((child) => child.text ?? '').join('');
}

/**
 * A collaboration service on a real HTTP server, with posts kept in a map, and
 * clients that connect to it as a browser's provider does.
 */
export async function createHarness({
  limits = {},
  enabled = () => true,
}: { limits?: Partial<CollaborationLimits>; enabled?: () => boolean } = {}) {
  const posts = new Map<string, CollaborationPost>();
  const loads: string[] = [];
  const logging = createLoggingFake();
  const libraries: YjsLibraries = await import(
    // @ts-expect-error an ES module with no types of its own; YjsLibraries describes it
    '../../../../../core/server/lib/yjs-libraries.mjs'
  );

  const events = new EventEmitter();
  const saves: Array<{
    id: string;
    lexical: string;
    userId: string | null;
    saveRevision: boolean;
  }> = [];
  let failNextSave: Error | null = null;

  /** A post as the model's events carry it, with what it was before the save. */
  const modelOf = (post: CollaborationPost, before: Partial<Record<string, unknown>> = {}) => {
    const now: Record<string, unknown> = {
      status: post.status,
      lexical: post.lexical,
      updated_at: post.updatedAt,
    };
    return {
      id: post.id,
      get: (field: string) => now[field],
      previous: (field: string) => (field in before ? before[field] : now[field]),
    };
  };

  /** Something other than the room saves the post, as the API or an integration does. */
  function saveFromOutside(id: string, change: Partial<CollaborationPost>) {
    const post = posts.get(id)!;
    const before = { status: post.status, lexical: post.lexical };
    Object.assign(post, change, { updatedAt: new Date(post.updatedAt.getTime() + 1000) });
    events.emit('post.edited', modelOf(post, before));
  }

  let seeds = 0;
  const service = new CollaborationService({
    libraries,
    codec: {
      ...codec,
      seedDocument: (doc: Y.Doc, lexical: string) => {
        seeds += 1;
        codec.seedDocument(doc, lexical);
      },
    } as never,
    domWindow: window,
    posts: {
      async find(id) {
        loads.push(id);
        const post = posts.get(id);
        return post ? { ...post } : null;
      },
      // The model's rule: a save names the version it was made from, and is
      // refused when the post has moved on
      async save({ id, lexical, updatedAt, userId, saveRevision }) {
        const post = posts.get(id);
        if (!post || post.updatedAt.getTime() !== updatedAt.getTime()) {
          throw new errors.UpdateCollisionError({ message: 'Saving failed!' });
        }
        if (failNextSave) {
          const failure = failNextSave;
          failNextSave = null;
          throw failure;
        }
        const previous = post.lexical;
        post.lexical = lexical;
        post.updatedAt = new Date(post.updatedAt.getTime() + 1000);
        saves.push({ id, lexical, userId, saveRevision: saveRevision === true });
        events.emit('post.edited', modelOf(post, { lexical: previous }));
        return { updatedAt: post.updatedAt };
      },
    },
    events,
    isEnabled: enabled,
    getAdminOrigin: () => ADMIN_ORIGIN,
    logging,
    limits,
  });
  service.start();

  const sockets = new Set<Duplex>();
  const server = http.createServer((_request, response) => {
    response.statusCode = 404;
    response.end();
  });
  server.on('upgrade', (request, socket, head) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    service.handleUpgrade(request, socket, head);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;
  const endpoint = `ws://127.0.0.1:${port}/ghost/api/admin/collaboration/ws/`;

  const clients: Client[] = [];

  function addPost(id: string, overrides: Partial<CollaborationPost> = {}) {
    const post: CollaborationPost = {
      id,
      status: 'draft',
      lexical: storedBody(),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      ...overrides,
    };
    posts.set(id, post);
    return post;
  }

  const ticketFor = (postId: string, userId = 'user-1') =>
    service.issueTicket({ userId, postId, format: codec.COLLABORATION_FORMAT });

  /**
   * Connects a client to a room. `getToken` is asked on every connection, as the
   * browser's provider asks Ghost Admin.
   */
  function connect(options: {
    room: string;
    getToken: () => Promise<string>;
    origin?: string | null;
  }) {
    const client = createCollaborationClient({ endpoint, origin: ADMIN_ORIGIN, ...options });
    clients.push(client);
    return client;
  }

  /** Connects a user to a post the way Admin does: a ticket, then the socket. */
  async function join(postId: string, userId = 'user-1'): Promise<Client> {
    const { room } = await ticketFor(postId, userId);
    const client = connect({
      room,
      getToken: async () => (await ticketFor(postId, userId)).ticket,
    });
    await until(() => client.syncedCount > 0);
    return client;
  }

  /** Cuts every socket under the server, as a proxy with a connection time limit does. */
  function cutSockets() {
    for (const socket of sockets) {
      socket.destroy();
    }
  }

  /** A bare handshake, answered with the status the server gave it. */
  function handshake(headers: Record<string, string>) {
    return new Promise<number>((resolve, reject) => {
      const request = http.request({
        host: '127.0.0.1',
        port,
        path: '/ghost/api/admin/collaboration/ws/',
        headers: {
          Connection: 'Upgrade',
          Upgrade: 'websocket',
          'Sec-WebSocket-Version': '13',
          'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
          ...headers,
        },
      });
      request.on('upgrade', (response, socket) => {
        socket.destroy();
        resolve(response.statusCode ?? 0);
      });
      request.on('response', (response) => {
        response.resume();
        resolve(response.statusCode ?? 0);
      });
      request.on('error', reject);
      request.end();
    });
  }

  async function close() {
    for (const client of clients.splice(0)) {
      client.leave();
    }
    await service.stop();
    cutSockets();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }

  return {
    service,
    posts,
    loads,
    logging,
    endpoint,
    seedCount: () => seeds,
    saves,
    events,
    saveFromOutside,
    failNextSave(error: Error) {
      failNextSave = error;
    },
    addPost,
    ticketFor,
    connect,
    join,
    cutSockets,
    handshake,
    close,
  };
}

export const wait = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
