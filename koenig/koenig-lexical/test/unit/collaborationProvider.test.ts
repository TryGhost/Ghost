// @vitest-environment node
import {Doc} from 'yjs';
import {Server} from '@hocuspocus/server';
import {createCollaborationProvider} from '../../src/utils/collaboration-provider';
import {vi} from 'vitest';
import type {CollaborationProvider, MultiplayerEvent} from '../../src/utils/collaboration-provider';
import type {Duplex} from 'node:stream';

// The provider against a real Hocuspocus server, over a real websocket. The
// server here stands for Ghost's: it takes a token from each connection and
// refuses the ones it doesn't like.
describe('Collaboration provider', function () {
    let server: Server;
    let endpoint: string;
    let tokensSeen: string[];
    let sockets: Set<Duplex>;

    // Cuts every websocket under the server, as a proxy that limits how long
    // a connection may live does
    const cutSockets = () => sockets.forEach(socket => socket.destroy());
    const providers: CollaborationProvider[] = [];

    beforeEach(async function () {
        tokensSeen = [];
        server = new Server({
            port: 0,
            address: '127.0.0.1',
            quiet: true,
            stopOnSignals: false,
            async onAuthenticate({token}) {
                tokensSeen.push(token);
                if (token === 'refuse-me') {
                    throw new Error('not on the list');
                }
            }
        });
        sockets = new Set();
        server.httpServer.on('upgrade', (request, socket) => sockets.add(socket));
        await server.listen();
        endpoint = `ws://127.0.0.1:${server.address.port}/collaboration/ws/`;
    });

    afterEach(async function () {
        providers.splice(0).forEach(provider => provider.destroy());
        await server.destroy();
    });

    function join(options: {getToken?: () => Promise<string>} = {}) {
        const doc = new Doc();
        const events: MultiplayerEvent[] = [];
        const provider = createCollaborationProvider({
            endpoint,
            room: 'post',
            doc,
            getToken: options.getToken ?? (async () => 'ticket'),
            onEvent: event => events.push(event)
        });
        providers.push(provider);
        return {doc, events, provider};
    }

    const until = (condition: () => boolean) => vi.waitFor(() => expect(condition()).toBe(true), {timeout: 5000});

    it('tells Lexical when the document has arrived, under the name Lexical listens for', async function () {
        const {provider} = join();
        const onSync = vi.fn();
        const onStatus = vi.fn();
        provider.on('sync', onSync);
        provider.on('status', onStatus);

        // nothing happens until Lexical's plugin asks
        await new Promise((resolve) => {
            setTimeout(resolve, 50);
        });
        expect(tokensSeen).toEqual([]);

        provider.connect();
        await until(() => onSync.mock.calls.length > 0);
        expect(onSync).toHaveBeenCalledWith(true);
        expect(onStatus).toHaveBeenCalledWith({status: 'connected'});

        provider.off('sync', onSync);
        cutSockets();
        await until(() => tokensSeen.length === 2);
        expect(onSync).toHaveBeenCalledTimes(1);
    });

    it('asks for a new token for every connection', async function () {
        let issued = 0;
        const {provider, events} = join({getToken: async () => `ticket-${issued += 1}`});
        provider.connect();
        await until(() => events.some(event => event.type === 'synced'));

        cutSockets();
        await until(() => events.filter(event => event.type === 'synced').length === 2);

        expect(tokensSeen).toEqual(['ticket-1', 'ticket-2']);
        expect(events.some(event => event.type === 'closed')).toBe(true);
    });

    it('carries edits between two people, and edits made while the socket was down', async function () {
        const one = join();
        const two = join();
        one.provider.connect();
        two.provider.connect();
        await until(() => [one, two].every(({events}) => events.some(event => event.type === 'synced')));

        one.doc.getText('body').insert(0, 'one ');
        await until(() => two.doc.getText('body').toString() === 'one ');

        cutSockets();
        one.doc.getText('body').insert(0, 'offline-one ');
        two.doc.getText('body').insert(two.doc.getText('body').length, 'offline-two');

        await until(() => one.doc.getText('body').toString().includes('offline-two') && two.doc.getText('body').toString().includes('offline-one'));
        expect(one.doc.getText('body').toString()).toBe(two.doc.getText('body').toString());
    });

    it('hands the host what the server tells the room, and why it was refused', async function () {
        const {provider, events} = join();
        provider.connect();
        await until(() => events.some(event => event.type === 'synced'));

        server.hocuspocus.documents.get('post')?.broadcastStateless('{"type":"saved"}');
        await until(() => events.some(event => event.type === 'message'));
        expect(events.find(event => event.type === 'message')).toEqual({type: 'message', payload: '{"type":"saved"}'});

        const refused = join({getToken: async () => 'refuse-me'});
        refused.provider.connect();
        await until(() => refused.events.some(event => event.type === 'refused'));
        expect(refused.events.some(event => event.type === 'synced')).toBe(false);
    });
});
