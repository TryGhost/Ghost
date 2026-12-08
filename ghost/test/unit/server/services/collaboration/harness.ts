import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { JSDOM } from 'jsdom';
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import * as Y from 'yjs';
import * as codec from '@tryghost/kg-card-fields';
import { createLoggingFake } from '../../../../utils/logging-utils';
import {
  CollaborationService,
  type CollaborationLimits,
  type CollaborationPost,
  type YjsLibraries,
} from '../../../../../core/server/services/collaboration/collaboration-service';

export const ADMIN_ORIGIN = 'http://admin.ghost.test';

const { window } = new JSDOM();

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

export interface Client {
  doc: Y.Doc;
  provider: HocuspocusProvider;
  socket: HocuspocusProviderWebsocket;
  /** What the server said to the room, parsed. */
  messages: Array<Record<string, unknown>>;
  /** Why the server turned this client away, if it did. */
  refusals: string[];
  /** The close code and reason of each socket this client has had closed. */
  closes: Array<{ code: number; reason: string }>;
  syncedCount: number;
  /** The document as the stored post it would be saved as. */
  read(): unknown;
  /** Types at the start of the first paragraph, as an editor would. */
  type(text: string): void;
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
    },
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
   * browser's provider asks Ghost Admin; by default it gets a new ticket each time.
   */
  function connect({
    room,
    getToken,
    origin = ADMIN_ORIGIN,
  }: {
    room: string;
    getToken: () => Promise<string>;
    origin?: string | null;
  }): Client {
    const doc = new Y.Doc();
    // a WebSocket that says where it comes from, as a browser's does
    class BrowserSocket extends WebSocket {
      constructor(url: string) {
        super(url, (origin === null ? {} : { headers: { Origin: origin } }) as never);
      }
    }
    const socket = new HocuspocusProviderWebsocket({
      url: endpoint,
      preserveTrailingSlash: true,
      WebSocketPolyfill: BrowserSocket,
      // reconnect quickly, so tests of reconnection don't wait
      delay: 50,
      minDelay: 50,
      maxDelay: 200,
    });
    const client: Client = {
      doc,
      socket,
      messages: [],
      refusals: [],
      closes: [],
      syncedCount: 0,
      provider: undefined as never,
      read: () => codec.withDom(window, () => codec.readDocument(doc, Y)),
      type(text) {
        const paragraph = doc.get('root', Y.XmlText).toDelta()[0].insert as Y.XmlText;
        // offset 1: after the paragraph's first text node marker
        paragraph.insert(1, text);
      },
    };
    client.provider = new HocuspocusProvider({
      websocketProvider: socket,
      name: room,
      document: doc,
      token: getToken,
      onSynced: () => {
        client.syncedCount += 1;
      },
      onStateless: ({ payload }) => client.messages.push(JSON.parse(payload)),
      onAuthenticationFailed: ({ reason }) => client.refusals.push(reason),
      onClose: ({ event }) => client.closes.push({ code: event.code, reason: event.reason }),
    });
    client.provider.attach();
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
      client.provider.destroy();
      client.socket.destroy();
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
    addPost,
    ticketFor,
    connect,
    join,
    cutSockets,
    handshake,
    close,
  };
}

/** Waits for something another party does over the network. */
export async function until(condition: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error(`Timed out waiting for: ${condition.toString()}`);
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
  }
}

export const wait = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
