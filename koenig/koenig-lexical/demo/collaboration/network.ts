import * as Y from 'yjs';

// What one client tells the others about itself: its name, colour and caret.
// Lexical's collaboration plugin writes and reads it; the network only carries it.
type UserState = Record<string, unknown>;

// An in-memory stand-in for a y-websocket server, so two Koenig editors on one
// page can collaborate without a server. Each room holds the server's copy of
// one Y.Doc: a client that joins late gets the document from the room, as it
// would in production, whether or not another client is online. Every message
// takes `latency` milliseconds and messages arrive in the order they were sent.
export class Network {
    latency: number;
    private rooms = new Map<string, Room>();
    private inFlight = 0;

    constructor(latency = 15) {
        this.latency = latency;
    }

    get idle(): boolean {
        return this.inFlight === 0;
    }

    get roomIds(): string[] {
        return [...this.rooms.keys()];
    }

    room(id: string): Room {
        let room = this.rooms.get(id);
        if (!room) {
            room = new Room(this);
            this.rooms.set(id, room);
        }
        return room;
    }

    deliver(fn: () => void): void {
        this.inFlight += 1;
        setTimeout(() => {
            this.inFlight -= 1;
            fn();
        }, this.latency);
    }
}

class Room {
    readonly doc = new Y.Doc();
    readonly connections = new Set<InMemoryProvider>();

    constructor(network: Network) {
        this.doc.on('update', (update: Uint8Array, origin: unknown) => {
            for (const connection of this.connections) {
                if (connection !== origin) {
                    const receive = connection.receiver();
                    network.deliver(() => receive(update));
                }
            }
        });
    }
}

type AwarenessListener = () => void;

// Who is in the document and where their carets are, with the methods Lexical
// expects of a provider's awareness. Lexical only reads and writes whole
// states, so this holds them in a map and tells the room.
class InMemoryAwareness {
    private readonly states = new Map<number, UserState>();
    private readonly listeners = new Set<AwarenessListener>();
    private readonly clientId: number;
    private readonly publish: (state: UserState | null) => void;

    constructor(clientId: number, publish: (state: UserState | null) => void) {
        this.clientId = clientId;
        this.publish = publish;
    }

    getLocalState(): UserState | null {
        return this.states.get(this.clientId) ?? null;
    }

    getStates(): Map<number, UserState> {
        return this.states;
    }

    setLocalState(state: UserState): void {
        this.states.set(this.clientId, state);
        this.publish(state);
        this.emit();
    }

    setLocalStateField(field: string, value: unknown): void {
        const state = this.getLocalState();
        if (state !== null) {
            this.setLocalState({...state, [field]: value});
        }
    }

    on(_type: 'update', listener: AwarenessListener): void {
        this.listeners.add(listener);
    }

    off(_type: 'update', listener: AwarenessListener): void {
        this.listeners.delete(listener);
    }

    receive(clientId: number, state: UserState | null): void {
        if (state === null) {
            this.states.delete(clientId);
        } else {
            this.states.set(clientId, state);
        }
        this.emit();
    }

    forgetOthers(): void {
        for (const clientId of [...this.states.keys()]) {
            if (clientId !== this.clientId) {
                this.states.delete(clientId);
            }
        }
        this.emit();
    }

    private emit(): void {
        this.listeners.forEach(listener => listener());
    }
}

// One client's connection to the network. Taking the link offline disconnects
// every provider the client holds, and bringing it back online resyncs them.
export class ClientLink {
    readonly network: Network;
    readonly providers = new Set<InMemoryProvider>();
    providersCreated = 0;
    private isOnline = true;

    constructor(network: Network) {
        this.network = network;
    }

    get online(): boolean {
        return this.isOnline;
    }

    setOnline(online: boolean): void {
        this.isOnline = online;
        for (const provider of this.providers) {
            if (online) {
                provider.open();
            } else {
                provider.close();
            }
        }
    }

    // Lexical's CollaborationPlugin calls this once per document id: the main
    // document, and one per nested editor of a card that still has them.
    createProvider = (id: string, yjsDocMap: Map<string, Y.Doc>): InMemoryProvider => {
        let doc = yjsDocMap.get(id);
        if (doc === undefined) {
            doc = new Y.Doc();
            yjsDocMap.set(id, doc);
        } else {
            doc.load();
        }
        this.providersCreated += 1;
        return new InMemoryProvider(this, id, doc);
    };
}

type Listener = (payload: unknown) => void;

// One client's connection to one room, with the methods Lexical expects of a
// collaboration provider.
export class InMemoryProvider {
    readonly awareness: InMemoryAwareness;
    readonly roomId: string;
    private readonly link: ClientLink;
    private readonly doc: Y.Doc;
    private readonly listeners = new Map<string, Set<Listener>>();
    private wantsConnection = false;
    private connected = false;
    // Bumped on every connect and disconnect, so a message sent on an earlier
    // connection is dropped when it arrives. The sync on reconnect resends it.
    private epoch = 0;

    constructor(link: ClientLink, roomId: string, doc: Y.Doc) {
        this.link = link;
        this.roomId = roomId;
        this.doc = doc;
        this.awareness = new InMemoryAwareness(doc.clientID, state => this.sendAwareness(state));

        doc.on('update', (update: Uint8Array, origin: unknown) => {
            if (origin !== this && this.connected) {
                this.send(update);
            }
        });
    }

    connect(): void {
        this.wantsConnection = true;
        this.link.providers.add(this);
        this.open();
    }

    disconnect(): void {
        this.wantsConnection = false;
        this.link.providers.delete(this);
        this.close();
    }

    on(type: string, listener: Listener): void {
        let listeners = this.listeners.get(type);
        if (!listeners) {
            listeners = new Set();
            this.listeners.set(type, listeners);
        }
        listeners.add(listener);
    }

    off(type: string, listener: Listener): void {
        this.listeners.get(type)?.delete(listener);
    }

    open(): void {
        if (this.connected || !this.wantsConnection || !this.link.online) {
            return;
        }
        const {network} = this.link;
        const room = network.room(this.roomId);
        this.connected = true;
        this.epoch += 1;
        const epoch = this.epoch;
        room.connections.add(this);
        this.emit('status', {status: 'connected'});

        // The two-step Yjs sync: the client sends its state vector, the server
        // answers with what the client is missing, and the client then sends
        // what the server is missing. The provider reports `sync` when the
        // server's answer has been applied, as y-websocket does.
        const clientState = Y.encodeStateVector(this.doc);
        network.deliver(() => {
            if (this.epoch !== epoch) {
                return;
            }
            const missingOnClient = Y.encodeStateAsUpdate(room.doc, clientState);
            const serverState = Y.encodeStateVector(room.doc);
            network.deliver(() => {
                if (this.epoch !== epoch) {
                    return;
                }
                Y.applyUpdate(this.doc, missingOnClient, this);
                this.send(Y.encodeStateAsUpdate(this.doc, serverState));
                this.emit('sync', true);
            });
        });

        // tell the room this client is here, and learn who else is
        this.sendAwareness(this.awareness.getLocalState());
        for (const peer of room.connections) {
            if (peer !== this) {
                peer.sendAwareness(peer.awareness.getLocalState(), this);
            }
        }
    }

    close(): void {
        if (!this.connected) {
            return;
        }
        const {network} = this.link;
        const room = network.room(this.roomId);
        this.connected = false;
        this.epoch += 1;
        room.connections.delete(this);

        const clientId = this.doc.clientID;
        for (const peer of room.connections) {
            network.deliver(() => peer.awareness.receive(clientId, null));
        }
        this.awareness.forgetOthers();

        this.emit('status', {status: 'disconnected'});
        this.emit('sync', false);
    }

    // Returns a function that applies an update to this client's document, as
    // long as the connection the update was sent on is still open.
    receiver(): (update: Uint8Array) => void {
        const epoch = this.epoch;
        return (update) => {
            if (this.epoch === epoch) {
                // The provider is the origin, never null: Lexical's undo
                // manager treats a null origin as a local edit.
                Y.applyUpdate(this.doc, update, this);
            }
        };
    }

    private send(update: Uint8Array): void {
        const {network} = this.link;
        const room = network.room(this.roomId);
        const epoch = this.epoch;
        network.deliver(() => {
            if (this.epoch === epoch) {
                Y.applyUpdate(room.doc, update, this);
            }
        });
    }

    private sendAwareness(state: UserState | null, onlyTo?: InMemoryProvider): void {
        if (!this.connected || state === null) {
            return;
        }
        const {network} = this.link;
        const room = network.room(this.roomId);
        const clientId = this.doc.clientID;
        const epoch = this.epoch;
        for (const peer of onlyTo ? [onlyTo] : room.connections) {
            if (peer !== this) {
                network.deliver(() => {
                    if (this.epoch === epoch && peer.connected) {
                        peer.awareness.receive(clientId, state);
                    }
                });
            }
        }
    }

    private emit(type: string, payload: unknown): void {
        for (const listener of this.listeners.get(type) ?? []) {
            listener(payload);
        }
    }
}
