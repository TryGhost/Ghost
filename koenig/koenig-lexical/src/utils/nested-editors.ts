import MINIMAL_NODES from '../nodes/MinimalNodes';
import generateEditorState from './generateEditorState';
import {$generateDOMFromNodes} from '@lexical/html';
import {KOENIG_EDITOR_EXTENSIONS} from './editor-extensions';
import {KOENIG_EDITOR_NAMESPACE} from './constants';
import {buildEditorFromExtensions} from '@lexical/extension';
import {defineExtension} from 'lexical';
import {finishCardHtml} from './card-fields';
import type {EditorState, Klass, LexicalEditor, LexicalNode, LexicalNodeReplacement} from 'lexical';

const BLANK_EDITOR_STATE = JSON.stringify({
    root: {
        children: [
            {
                children: [],
                direction: null,
                format: '',
                indent: 0,
                type: 'paragraph',
                version: 1
            }
        ],
        direction: null,
        format: '',
        indent: 0,
        type: 'root',
        version: 1
    }
});

// A nested editor allows only the nodes it is given. It shares the main editor's
// namespace, because Lexical pastes its own clipboard format only between
// editors with the same namespace. Its content is set by the card that owns it.
type NestedEditorNodes = ReadonlyArray<Klass<LexicalNode> | LexicalNodeReplacement>;

// A card's node, which holds each nested editor under a property the card
// names, such as `__captionEditor`
type NestedEditorHost = Record<string, any>;

interface SetupNestedEditorOptions {
    editor?: LexicalEditor;
    initialEditorState?: string;
    nodes?: NestedEditorNodes;
}

export function createNestedEditor(nodes: NestedEditorNodes = MINIMAL_NODES) {
    return buildEditorFromExtensions(defineExtension({
        name: '@tryghost/koenig-lexical/NestedEditor',
        namespace: KOENIG_EDITOR_NAMESPACE,
        nodes: [...nodes],
        $initialEditorState: null,
        dependencies: KOENIG_EDITOR_EXTENSIONS
    }));
}

export function setupNestedEditor(node: NestedEditorHost, editorProperty: string, {editor, initialEditorState = BLANK_EDITOR_STATE, nodes = MINIMAL_NODES}: SetupNestedEditorOptions = {}) {
    if (editor) {
        node[editorProperty] = editor;
    } else {
        node[editorProperty] = createNestedEditor(nodes);

        // set up a blank document with a paragraph otherwise the editor won't receive focus
        const editorState = node[editorProperty].parseEditorState(initialEditorState);
        node[editorProperty].setEditorState(editorState, {tag: 'history-merge'}); // use history merge to prevent undo clearing the initial state
    }
}

export function populateNestedEditor(node: NestedEditorHost, editorProperty: string, html: string) {
    if (!html) {
        return;
    }

    const nestedEditor = node[editorProperty];
    const editorState = generateEditorState({
        editor: nestedEditor,
        initialHtml: html
    });
    
    nestedEditor.setEditorState(editorState, {tag: 'history-merge'}); // use history merge to prevent undo clearing the initial state

    // store the initial state separately as it's passed in to `<CollaborationPlugin />`
    // for use when there is no YJS document already stored
    node[`${editorProperty}InitialState`] = editorState;
}

// Cards save the content of their nested editors as HTML. The editor leaves a
// block's text direction to the browser and Lexical exports none, so without a
// `dir` a card's right-to-left text would be laid out left to right on a
// left-to-right site (and left-to-right text the other way on a right-to-left
// one). Each top-level block is saved with the direction of its text instead,
// as Lexical did itself up to 0.34.
//
// Lexical adds a second <br> after a block's trailing line break, because a
// <br> that ends a block doesn't render, and marks it as its own with
// data-lexical-managed-linebreak. The <br> is saved so the break shows on the
// site as in the editor; the marker is editor-only and is left out.
export function generateNestedEditorHtml(editor: LexicalEditor, editorState: EditorState = editor.getEditorState()): string {
    return editorState.read(() => {
        return finishCardHtml($generateDOMFromNodes(document.createElement('div'), null, editor));
    }, {editor});
}
