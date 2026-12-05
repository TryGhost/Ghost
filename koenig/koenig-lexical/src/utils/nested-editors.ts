import generateEditorState from './generateEditorState';
import {$generateHtmlFromNodes} from '@lexical/html';
import {KOENIG_EDITOR_EXTENSIONS} from './editor-extensions';
import {KOENIG_EDITOR_NAMESPACE} from './constants';
import {MINIMAL_NODES} from '../index.js';
import {buildEditorFromExtensions} from '@lexical/extension';
import {defineExtension} from 'lexical';
import type {EditorState, LexicalEditor} from 'lexical';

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
export function createNestedEditor(nodes = MINIMAL_NODES) {
    return buildEditorFromExtensions(defineExtension({
        name: '@tryghost/koenig-lexical/NestedEditor',
        namespace: KOENIG_EDITOR_NAMESPACE,
        nodes,
        $initialEditorState: null,
        dependencies: KOENIG_EDITOR_EXTENSIONS
    }));
}

export function setupNestedEditor(node, editorProperty, {editor, initialEditorState = BLANK_EDITOR_STATE, nodes = MINIMAL_NODES} = {}) {
    if (editor) {
        node[editorProperty] = editor;
    } else {
        node[editorProperty] = createNestedEditor(nodes);

        // set up a blank document with a paragraph otherwise the editor won't receive focus
        const editorState = node[editorProperty].parseEditorState(initialEditorState);
        node[editorProperty].setEditorState(editorState, {tag: 'history-merge'}); // use history merge to prevent undo clearing the initial state
    }
}

export function populateNestedEditor(node, editorProperty, html) {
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

// Cards save the content of their nested editors as HTML. Lexical exports
// text only with its editor active, so the state is read with that editor.
export function generateNestedEditorHtml(editor: LexicalEditor, editorState: EditorState = editor.getEditorState()): string {
    return editorState.read(() => $generateHtmlFromNodes(editor, null), {editor});
}
