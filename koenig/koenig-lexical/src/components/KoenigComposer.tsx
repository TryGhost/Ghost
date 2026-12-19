import DEFAULT_NODES from '../nodes/DefaultNodes';
import KoenigComposerContext from '../context/KoenigComposerContext';
import React from 'react';
import defaultTheme from '../themes/default';
import {CardFieldSlotsExtension} from '../utils/card-fields';
import {CollaborationPlugin} from '@lexical/react/LexicalCollaborationPlugin';
import {DEFAULT_CONFIG} from '@tryghost/kg-default-nodes';
import {Doc} from 'yjs';
import {KOENIG_EDITOR_EXTENSIONS} from '../utils/editor-extensions';
import {KOENIG_EDITOR_NAMESPACE} from '../utils/constants';
import {KoenigSelectedCardContext} from '../context/KoenigSelectedCardContext';
import {LexicalCollaboration} from '@lexical/react/LexicalCollaborationContext';
import {LexicalComposerContext, createLexicalComposerContext} from '@lexical/react/LexicalComposerContext';
import {TKContext} from '../context/TKContext';
import {WebsocketProvider} from 'y-websocket';
import {buildEditorFromExtensions} from '@lexical/extension';
import {defineExtension} from 'lexical';

// Catch any errors that occur during Lexical updates and log them
// or throw them as needed. If you don't throw them, Lexical will
// try to recover gracefully without losing user data.
function defaultOnError(error) {
    console.error(error);
}

const defaultConfig = {
    namespace: KOENIG_EDITOR_NAMESPACE,
    theme: defaultTheme,
    html: DEFAULT_CONFIG.html
};

const KoenigComposer = ({
    initialEditorState,
    nodes = [...DEFAULT_NODES],
    onError = defaultOnError,
    fileUploader = {},
    cardConfig = {},
    darkMode = false,
    // Where cards keep their rich-text fields: 'nested' for a nested editor
    // per field, 'slots' for slots in the main document. Read once, when the
    // editor is created.
    cardFieldMode = 'nested',
    enableMultiplayer: isMultiplayerRequested = false,
    isTKEnabled,
    multiplayerEndpoint,
    multiplayerDebug = true,
    multiplayerDocId,
    multiplayerProviderFactory,
    multiplayerUsername,
    children
}) => {
    // Collaboration syncs the main document only, so it needs every card field
    // to be in it. With nested editors the text in cards would stay on the
    // client that typed it, so the editor runs without collaboration instead.
    const enableMultiplayer = isMultiplayerRequested && cardFieldMode === 'slots';
    React.useEffect(() => {
        if (isMultiplayerRequested && !enableMultiplayer) {
            console.error('<KoenigComposer> `enableMultiplayer` needs `cardFieldMode="slots"`; the editor is running without collaboration');
        }
    }, [isMultiplayerRequested, enableMultiplayer]);

    // Built once, like LexicalComposer's editor, so later prop changes are ignored
    const composerContext = React.useMemo(() => {
        let editorState = initialEditorState;

        // root needs to have at least one paragraph node for the editor to work
        if (editorState) {
            if (typeof editorState === 'string') {
                editorState = JSON.parse(editorState);
            }

            if (editorState.root?.children?.length === 0) {
                editorState.root.children.push({
                    children: [],
                    direction: null,
                    format: '',
                    indent: 0,
                    type: 'paragraph',
                    version: 1
                });
            }

            editorState = JSON.stringify(editorState);
        }

        const editor = buildEditorFromExtensions(defineExtension({
            name: '@tryghost/koenig-lexical/Editor',
            ...defaultConfig,
            nodes,
            onError,
            // the collaboration plugin owns the content in multiplayer
            $initialEditorState: enableMultiplayer ? null : editorState,
            dependencies: cardFieldMode === 'slots' ? [...KOENIG_EDITOR_EXTENSIONS, CardFieldSlotsExtension] : KOENIG_EDITOR_EXTENSIONS
        }));
        return [editor, createLexicalComposerContext(null, defaultConfig.theme)];
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    React.useEffect(() => {
        const [editor] = composerContext;
        // React's Strict Mode unmounts and remounts once straight away; the
        // editor must survive that
        let didMount = false;
        queueMicrotask(() => {
            didMount = true;
        });
        return () => {
            if (didMount) {
                editor.dispose();
            }
        };
    }, [composerContext]);

    const editorContainerRef = React.useRef(null);
    const onWordCountChangeRef = React.useRef(null);
    const onSelectionWordCountChangeRef = React.useRef(null);
    const selectionWordCountsRef = React.useRef(new Map());
    // starts as undefined (not null) so SelectionWordCountPlugin's first
    // emission always fires, including the initial no-selection null
    const lastEmittedSelectionWordCountRef = React.useRef(undefined);

    if (!fileUploader.useFileUpload) {
        fileUploader.useFileUpload = function () {
            console.error('<KoenigComposer> requires a `fileUploader` prop object to be passed containing a `useFileUpload` custom hook');
            return;
        };
    }

    const createWebsocketProvider = React.useCallback((id, yjsDocMap) => {
        let doc = yjsDocMap.get(id);

        if (doc === undefined) {
            doc = new Doc();
            yjsDocMap.set(id, doc);
        } else {
            doc.load();
        }

        const provider = new WebsocketProvider(
            multiplayerEndpoint,
            multiplayerDocId + '/' + id,
            doc,
            {connect: false}
        );

        if (multiplayerDebug) {
            provider.on('status', (event) => {

                console.log(event.status, `id: ${multiplayerDocId}/${id}`); // logs "connected" or "disconnected"
            });
        }

        return provider;
    }, [multiplayerEndpoint, multiplayerDocId, multiplayerDebug]);

    // a host that has its own connection to the shared document supplies the
    // provider; otherwise the editor opens a websocket to `multiplayerEndpoint`
    const createMultiplayerProvider = multiplayerProviderFactory ?? createWebsocketProvider;

    // CollaborationPlugin and useCollaborationContext need this provider around
    // the main editor's composer; card editors share it
    return (
        <LexicalCollaboration>
            <LexicalComposerContext.Provider value={composerContext}>
                <KoenigComposerContext.Provider value={{
                    fileUploader,
                    editorContainerRef,
                    cardConfig,
                    darkMode,
                    enableMultiplayer,
                    isTKEnabled,
                    multiplayerEndpoint,
                    multiplayerDocId,
                    multiplayerUsername,
                    createMultiplayerProvider,
                    onWordCountChangeRef,
                    onSelectionWordCountChangeRef,
                    selectionWordCountsRef,
                    lastEmittedSelectionWordCountRef,
                    onError
                }}>
                    <KoenigSelectedCardContext>
                        <TKContext>
                            {enableMultiplayer ? (
                                <CollaborationPlugin
                                    id="main"
                                    initialEditorState={initialEditorState}
                                    providerFactory={createMultiplayerProvider}
                                    shouldBootstrap={true}
                                    username={multiplayerUsername}
                                />
                            ) : null}
                            {children}
                        </TKContext>
                    </KoenigSelectedCardContext>
                </KoenigComposerContext.Provider>
            </LexicalComposerContext.Provider>
        </LexicalCollaboration>
    );
};

export default KoenigComposer;
