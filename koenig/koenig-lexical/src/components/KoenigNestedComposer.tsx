import KoenigComposerContext from '../context/KoenigComposerContext';
import NestedEditorSelectionPlugin from '../plugins/NestedEditorSelectionPlugin';
import React from 'react';
import SelectionWordCountPlugin from '../plugins/SelectionWordCountPlugin';
import WordCountPlugin from '../plugins/WordCountPlugin';
import {CollaborationPlugin} from '@lexical/react/LexicalCollaborationPlugin';
import {LexicalNestedComposer} from '@lexical/react/LexicalNestedComposer';
import {useCollaborationContext} from '@lexical/react/LexicalCollaborationContext';

const KoenigNestedComposer = ({initialEditor, initialEditorState, initialTheme, skipCollabChecks, skipEditableListener, children} = {}) => {
    const {isCollabActive} = useCollaborationContext();
    const {createMultiplayerProvider, onWordCountChangeRef, onSelectionWordCountChangeRef} = React.useContext(KoenigComposerContext);

    return (
        <LexicalNestedComposer
            initialEditor={initialEditor}
            initialTheme={initialTheme}
            skipCollabChecks={skipCollabChecks}
            skipEditableListener={skipEditableListener}
        >
            {isCollabActive ? (
                <CollaborationPlugin
                    id={initialEditor.getKey()}
                    initialEditorState={initialEditorState}
                    providerFactory={createMultiplayerProvider}
                    shouldBootstrap={true}
                />
            ) : null }
            <NestedEditorSelectionPlugin />
            {onWordCountChangeRef?.current ? (
                <WordCountPlugin onChange={onWordCountChangeRef.current} />
            ) : null}
            {onSelectionWordCountChangeRef?.current ? (
                <SelectionWordCountPlugin onChange={onSelectionWordCountChangeRef.current} />
            ) : null}
            {children}
        </LexicalNestedComposer>
    );
};

export default KoenigNestedComposer;
