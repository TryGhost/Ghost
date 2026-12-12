import {createHeadlessEditor} from '@lexical/headless';
import {$getRoot} from 'lexical';
import {ExtendedQuoteNode} from '../../src/index.js';
import type {ElementNode} from 'lexical';

describe('ExtendedQuoteNode', function () {
    describe('importJSON', function () {
        it('builds an ExtendedQuoteNode without going through QuoteNode', function () {
            // only ExtendedQuoteNode is registered, so building the node through
            // QuoteNode's node replacement would fail
            const editor = createHeadlessEditor({
                nodes: [ExtendedQuoteNode],
                onError(e: Error) {
                    throw e;
                }
            });

            const editorState = editor.parseEditorState(JSON.stringify({
                root: {
                    children: [{
                        children: [],
                        direction: 'ltr',
                        format: 'center',
                        indent: 1,
                        type: 'extended-quote',
                        version: 1
                    }],
                    direction: null,
                    format: '',
                    indent: 0,
                    type: 'root',
                    version: 1
                }
            }));

            editorState.read(() => {
                const quote = $getRoot().getFirstChild() as ElementNode;
                expect(quote).toBeInstanceOf(ExtendedQuoteNode);
                expect(quote.getFormatType()).toBe('center');
                expect(quote.getIndent()).toBe(1);
                expect(quote.getDirection()).toBe('ltr');
            });
        });
    });
});
