import {HocuspocusProvider, HocuspocusProviderWebsocket} from '@hocuspocus/provider';
import type {Doc} from 'yjs';
import type {Provider} from '@lexical/yjs';

// What a host is told about the connection to the people it is editing with.
// A message is whatever the server sent to everyone in the room, as text; the
// editor doesn't read it.
export type MultiplayerEvent =
    | {type: 'status'; status: 'connecting' | 'connected' | 'disconnected'}
    | {type: 'synced'}
    | {type: 'unsynced'; changes: number}
    | {type: 'message'; payload: string}
    | {type: 'refused'; reason: string}
    | {type: 'closed'; code: number; reason: string};

export interface CollaborationProviderOptions {
    // The websocket address of the collaboration server
    endpoint: string;
    // The name of the shared document on that server
    room: string;
    doc: Doc;
    // Asked for on every connection, the first and each reconnection, so a
    // server can hand out credentials that work once
    getToken?: () => Promise<string>;
    onEvent?: (event: MultiplayerEvent) => void;
}

export interface CollaborationProvider extends Provider {
    destroy(): void;
}

// Connects a shared document to a Hocuspocus server, in the shape Lexical's
// collaboration plugin asks of a provider.
//
// The plugin wants a `sync` event; Hocuspocus calls it `synced`. Everything
// else the plugin uses (awareness, connect, disconnect, `status`) Hocuspocus
// has under the same name. The plugin also listens for `update` and `reload`,
// which no provider of ours sends.
//
// It lives in this package because the editor bundles its own copy of Yjs: a
// provider made by the host would be working with a second copy, which Yjs
// doesn't support.
export function createCollaborationProvider({endpoint, room, doc, getToken, onEvent = () => {}}: CollaborationProviderOptions): CollaborationProvider {
    const socket = new HocuspocusProviderWebsocket({
        url: endpoint,
        // the server's address is used as given, trailing slash included
        preserveTrailingSlash: true,
        // Lexical's plugin decides when to connect
        autoConnect: false
    });
    const provider = new HocuspocusProvider({
        websocketProvider: socket,
        name: room,
        document: doc,
        token: getToken ?? null,
        onStatus: ({status}) => onEvent({type: 'status', status}),
        onSynced: () => onEvent({type: 'synced'}),
        onUnsyncedChanges: ({number}) => onEvent({type: 'unsynced', changes: number}),
        onStateless: ({payload}) => onEvent({type: 'message', payload}),
        onAuthenticationFailed: ({reason}) => onEvent({type: 'refused', reason}),
        onClose: ({event}) => onEvent({type: 'closed', code: event.code, reason: event.reason})
    });
    provider.attach();

    // Lexical's listeners by the wrapper registered for each, so `off` can
    // find the wrapper again
    const syncListeners = new Map<(isSynced: boolean) => void, () => void>();

    return {
        // y-protocols' awareness; Lexical asks for less than it has
        awareness: provider.awareness as unknown as Provider['awareness'],
        connect: async () => {
            await socket.connect();
        },
        disconnect: () => socket.disconnect(),
        on(type: string, listener: (...args: never[]) => void) {
            if (type === 'sync') {
                const onSync = listener as (isSynced: boolean) => void;
                const onSynced = () => onSync(true);
                syncListeners.set(onSync, onSynced);
                provider.on('synced', onSynced);
            } else if (type === 'status') {
                provider.on('status', listener);
            }
        },
        off(type: string, listener: (...args: never[]) => void) {
            if (type === 'sync') {
                const onSync = listener as (isSynced: boolean) => void;
                const onSynced = syncListeners.get(onSync);
                if (onSynced) {
                    provider.off('synced', onSynced);
                    syncListeners.delete(onSync);
                }
            } else if (type === 'status') {
                provider.off('status', listener);
            }
        },
        destroy: () => {
            provider.destroy();
            socket.destroy();
        }
    };
}
