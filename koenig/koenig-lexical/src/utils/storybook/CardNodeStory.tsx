import CardContext from '../../context/CardContext';
import React from 'react';
import {$getRoot, $parseSerializedNode} from 'lexical';
// from the package's entry point, which loads the node modules in an order
// their circular imports work in
import {DEFAULT_NODES} from '../../index.js';
import {LexicalCollaboration} from '@lexical/react/LexicalCollaborationContext';
import {LexicalComposer} from '@lexical/react/LexicalComposer';
import {useLexicalComposerContext} from '@lexical/react/LexicalComposerContext';

const noop = () => {};

const CardNodeContext = ({isSelected, isEditing, children}) => {
    const [editor] = useLexicalComposerContext();
    // `read` first applies the update that put the node in the document
    const nodeKey = editor.read(() => $getRoot().getFirstChildOrThrow().getKey());

    return (
        <CardContext.Provider value={{
            isSelected,
            isEditing,
            nodeKey,
            captionHasFocus: null,
            cardWidth: 'regular',
            setCardWidth: noop,
            setCaptionHasFocus: noop,
            setEditing: noop,
            cardContainerRef: React.createRef()
        }}>
            {children}
        </CardContext.Provider>
    );
};

// Gives a story's card component what an editor gives it: an editor that holds
// the card's node, and the card's context. A card component finds its
// rich-text fields through both (see KoenigCardField), so it can't be rendered
// with props alone.
//
// `node` is the card as saved JSON without `version`, such as
// `{type: 'callout', calloutText: '<p>Hello</p>'}`. The editor is built again
// when it changes, so a story's controls can change a field's content.
export const CardNodeStory = ({node, isSelected = false, isEditing = false, children}) => {
    const serializedNode = JSON.stringify({version: 1, ...node});
    const initialConfig = React.useMemo(() => ({
        namespace: 'Storybook card',
        nodes: [...DEFAULT_NODES],
        onError(error) {
            throw error;
        },
        editorState() {
            $getRoot().append($parseSerializedNode(JSON.parse(serializedNode)));
        }
    }), [serializedNode]);

    // a card's nested editors ask for the collaboration context, as KoenigComposer provides it
    return (
        <LexicalCollaboration>
            <LexicalComposer key={serializedNode} initialConfig={initialConfig}>
                <CardNodeContext isEditing={isEditing} isSelected={isSelected}>
                    {children}
                </CardNodeContext>
            </LexicalComposer>
        </LexicalCollaboration>
    );
};
