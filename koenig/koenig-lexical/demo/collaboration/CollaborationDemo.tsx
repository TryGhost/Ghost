import React from 'react';
import {ClientLink, Network} from './network';
import {KoenigComposer, KoenigEditor} from '../../src';
import {fileTypes, useFileUpload} from '../utils/useFileUpload';
import {useCollaborationContext} from '@lexical/react/LexicalCollaborationContext';
import {useLexicalComposerContext} from '@lexical/react/LexicalComposerContext';
import {useSearchParams} from 'react-router-dom';
import type {Doc} from 'yjs';
import type {LexicalEditor} from 'lexical';

// Two or more Koenig editors on one page, editing the same document through an
// in-memory network. It is how the acceptance tests run collaboration, and a
// way to try it by hand without a websocket server. The layout is inline
// styles: the demo's stylesheet only reaches inside an editor.
//
// `/#/collaboration?clients=2&latency=15&content=<document JSON>`. Every client
// is given the same `content`, as every browser that opens a post is given the
// same saved post, and the first one to connect puts it into the shared
// document. The editors keep card fields in slots, which collaboration needs;
// a client named in `nestedClients` (`nestedClients=B`) is built with nested
// editors instead, and KoenigComposer then leaves it out of the collaboration.

const CLIENT_NAMES = ['A', 'B', 'C'];

// What the tests read about one client
export interface CollaborationClient {
    name: string;
    link: ClientLink;
    editor: LexicalEditor | null;
    yjsDocMap: Map<string, Doc> | null;
    // the document as the host last received it from `onChange`, and how often
    saved: unknown;
    saveCount: number;
}

export interface CollaborationHarness {
    network: Network;
    clients: Record<string, CollaborationClient>;
}

declare global {
    // eslint-disable-next-line no-unused-vars
    interface Window {
        __collaboration?: CollaborationHarness;
    }
}

function ExposeClient({client}: {client: CollaborationClient}) {
    const [editor] = useLexicalComposerContext();
    const {yjsDocMap} = useCollaborationContext();

    React.useEffect(() => {
        client.editor = editor;
        client.yjsDocMap = yjsDocMap;
    }, [client, editor, yjsDocMap]);

    return null;
}

function ClientEditor({client, content}: {client: CollaborationClient; content: string | null}) {
    const [searchParams] = useSearchParams();
    // uploads become data: URLs, which the other clients can show
    const fileUploader = {useFileUpload: useFileUpload({isMultiplayer: true}), fileTypes};
    const onChange = React.useCallback((saved: unknown) => {
        client.saved = saved;
        client.saveCount += 1;
    }, [client]);

    return (
        <section data-collaboration-client={client.name} style={{flex: 1, minWidth: 0, padding: '24px 32px', borderRight: '1px solid #e5e7eb'}}>
            <h2 style={{margin: '0 0 24px', font: '600 12px sans-serif', textTransform: 'uppercase', color: '#6b7280'}}>Client {client.name}</h2>
            <KoenigComposer
                cardConfig={{}}
                cardFieldMode={searchParams.get('nestedClients')?.includes(client.name) ? 'nested' : 'slots'}
                enableMultiplayer={true}
                fileUploader={fileUploader}
                initialEditorState={content}
                isTKEnabled={true}
                multiplayerDebug={false}
                multiplayerDocId="collaboration-demo"
                multiplayerProviderFactory={client.link.createProvider}
                multiplayerUsername={client.name}
            >
                <KoenigEditor onChange={onChange} />
                <ExposeClient client={client} />
            </KoenigComposer>
        </section>
    );
}

const CollaborationDemo = () => {
    const [searchParams] = useSearchParams();
    const content = searchParams.get('content');
    const [harness] = React.useState<CollaborationHarness>(() => {
        return {network: new Network(Number(searchParams.get('latency') ?? 15)), clients: {}};
    });
    const [clientCount, setClientCount] = React.useState(Number(searchParams.get('clients') ?? 2));

    const clients = CLIENT_NAMES.slice(0, clientCount).map((name) => {
        harness.clients[name] ??= {name, link: new ClientLink(harness.network), editor: null, yjsDocMap: null, saved: null, saveCount: 0};
        return harness.clients[name];
    });

    React.useEffect(() => {
        window.__collaboration = harness;
        return () => {
            delete window.__collaboration;
        };
    }, [harness]);

    return (
        <div className="koenig-demo" style={{height: '100%', overflow: 'auto'}}>
            <div style={{padding: '12px 32px', borderBottom: '1px solid #e5e7eb'}}>
                <button
                    data-testid="add-client"
                    disabled={clientCount >= CLIENT_NAMES.length}
                    type="button"
                    onClick={() => setClientCount(count => count + 1)}
                >
                    Add a client
                </button>
            </div>
            <div style={{display: 'flex', alignItems: 'stretch', minHeight: '100%'}}>
                {clients.map(client => <ClientEditor key={client.name} client={client} content={content} />)}
            </div>
        </div>
    );
};

export default CollaborationDemo;
