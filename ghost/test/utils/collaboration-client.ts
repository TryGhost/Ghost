import { JSDOM } from 'jsdom';
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import * as Y from 'yjs';
import * as codec from '@tryghost/kg-card-fields';

const { window } = new JSDOM();

/** Someone editing a post with others, as their browser's provider connects them. */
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
  /** Disconnects for good. */
  leave(): void;
}

/**
 * Connects to a room of the collaboration service over a WebSocket, with the
 * Hocuspocus provider the editor uses. `getToken` is asked on every connection,
 * the first and each reconnection.
 */
export function createCollaborationClient({
  endpoint,
  room,
  getToken,
  origin,
}: {
  endpoint: string;
  room: string;
  getToken: () => Promise<string>;
  /** The page the socket is opened from; null sends no Origin, as a script would. */
  origin: string | null;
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
      // offset 1: after the embed that stands for the paragraph's first text node
      paragraph.insert(1, text);
    },
    leave() {
      client.provider.destroy();
      socket.destroy();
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
  return client;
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
