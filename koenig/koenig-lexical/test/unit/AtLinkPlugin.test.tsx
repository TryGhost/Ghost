import {$createAtLinkNode, $createAtLinkSearchNode, $createZWNJNode, AtLinkNode, AtLinkSearchNode, ZWNJNode} from '@tryghost/kg-default-nodes';
import {$createParagraphNode, $createRangeSelection, $getRoot, $setSelection, DELETE_CHARACTER_COMMAND, createEditor} from 'lexical';
import {KoenigAtLinkPlugin} from '../../src/plugins/AtLinkPlugin';
import {act, cleanup, render} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {LexicalEditor} from 'lexical';

const context = vi.hoisted(() => ({editor: null as LexicalEditor | null}));
vi.mock('@lexical/react/LexicalComposerContext', () => ({useLexicalComposerContext: () => [context.editor]}));

describe('KoenigAtLinkPlugin', () => {
    let editor: LexicalEditor;
    let onError: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        onError = vi.fn();
        editor = createEditor({onError, nodes: [AtLinkNode, AtLinkSearchNode, ZWNJNode]});
        context.editor = editor;
        // the plugin listens for a typed '@' on the root element
        vi.spyOn(editor, 'getRootElement').mockReturnValue(document.createElement('div'));
        render(<KoenigAtLinkPlugin searchLinks={async () => []} siteUrl="https://example.com" />);
    });

    afterEach(() => {
        cleanup();
        vi.restoreAllMocks();
    });

    // When Lexical reads the browser's caret in an emptied search it can put
    // the caret on the at-link node, after the search node, instead of in the
    // search node's text.
    function deleteWithCaretAfterSearchNode(searchText: string, isBackward: boolean) {
        let handled;
        let text;
        act(() => {
            editor.update(() => {
                const atLinkNode = $createAtLinkNode();
                atLinkNode.append($createZWNJNode(), $createAtLinkSearchNode(searchText));
                const paragraph = $createParagraphNode().append(atLinkNode);
                $getRoot().append(paragraph);

                const selection = $createRangeSelection();
                selection.anchor.set(atLinkNode.getKey(), 2, 'element');
                selection.focus.set(atLinkNode.getKey(), 2, 'element');
                $setSelection(selection);

                handled = editor.dispatchCommand(DELETE_CHARACTER_COMMAND, isBackward);
                text = paragraph.getTextContent();
            }, {discrete: true});
        });
        expect(onError).not.toHaveBeenCalled();
        return {handled, text};
    }

    it.each([true, false])('reverts an at-link with an empty search to "@" (backward: %s)', (isBackward) => {
        expect(deleteWithCaretAfterSearchNode('', isBackward)).toEqual({handled: true, text: '@'});
    });

    it('leaves Backspace after search text to Lexical', () => {
        expect(deleteWithCaretAfterSearchNode('AB', true).handled).toBe(false);
    });
});
