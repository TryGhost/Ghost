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
    let rootElement: HTMLElement;

    beforeEach(() => {
        onError = vi.fn();
        editor = createEditor({onError, nodes: [AtLinkNode, AtLinkSearchNode, ZWNJNode], theme: {atLinkSearch: 'at-link-search'}});
        context.editor = editor;
        // the plugin listens for a typed '@' on the root element
        rootElement = document.createElement('div');
        document.body.append(rootElement);
        editor.setRootElement(rootElement);
        render(<KoenigAtLinkPlugin searchLinks={async () => []} siteUrl="https://example.com" />);
    });

    afterEach(() => {
        cleanup();
        rootElement.remove();
        vi.restoreAllMocks();
    });

    type CaretPosition = 'at-link' | 'zwnj' | 'search';

    // Deletes with the caret at `offset` in the at-link node, its ZWNJ or its
    // search node, and returns whether the plugin handled it and the paragraph's
    // text afterwards
    function deleteInAtLink(searchText: string, caret: CaretPosition, offset: number, isBackward: boolean) {
        let handled;
        let text;
        act(() => {
            editor.update(() => {
                const atLinkNode = $createAtLinkNode();
                const zwnjNode = $createZWNJNode();
                const searchNode = $createAtLinkSearchNode(searchText);
                atLinkNode.append(zwnjNode, searchNode);
                const paragraph = $createParagraphNode().append(atLinkNode);
                $getRoot().clear().append(paragraph);

                const caretNode = {'at-link': atLinkNode, zwnj: zwnjNode, search: searchNode}[caret];
                const type = caret === 'at-link' ? 'element' : 'text';
                const selection = $createRangeSelection();
                selection.anchor.set(caretNode.getKey(), offset, type);
                selection.focus.set(caretNode.getKey(), offset, type);
                $setSelection(selection);

                handled = editor.dispatchCommand(DELETE_CHARACTER_COMMAND, isBackward);
                text = paragraph.getTextContent();
            // jsdom can't measure text, so Lexical mustn't put the native
            // selection in it and scroll it into view
            }, {discrete: true, tag: 'skip-dom-selection'});
        });
        expect(onError).not.toHaveBeenCalled();
        return {handled, text};
    }

    // When Lexical reads the browser's caret in an emptied search it can put
    // the caret on the at-link node, after the search node
    it.each([true, false])('reverts an at-link with an empty search to "@" from the at-link node (backward: %s)', (isBackward) => {
        expect(deleteInAtLink('', 'at-link', 2, isBackward)).toEqual({handled: true, text: '@'});
    });

    it.each([0, 1])('reverts an at-link to "@" and its search text on Backspace after the ZWNJ (offset %i)', (offset) => {
        expect(deleteInAtLink('AB', 'zwnj', offset, true)).toEqual({handled: true, text: '@AB'});
    });

    it('reverts an at-link on Backspace at the start of its search text', () => {
        expect(deleteInAtLink('AB', 'search', 0, true)).toEqual({handled: true, text: '@AB'});
    });

    it('reverts an at-link on Delete at the end of its search text', () => {
        expect(deleteInAtLink('AB', 'search', 2, false)).toEqual({handled: true, text: '@AB'});
    });

    it.each([
        ['Backspace inside the search text', 'search', 1, true],
        ['Backspace at the end of the search text', 'search', 2, true],
        ['Delete at the start of the search text', 'zwnj', 1, false]
    ] as const)('leaves %s to Lexical', (_name, caret, offset, isBackward) => {
        expect(deleteInAtLink('AB', caret, offset, isBackward).handled).toBe(false);
    });
});
