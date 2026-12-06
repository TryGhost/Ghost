import {createHeadlessEditor} from '@lexical/headless';
import {HeadingNode, QuoteNode} from '@lexical/rich-text';
import {
    AsideNode,
    AtLinkNode,
    AtLinkSearchNode,
    ExtendedHeadingNode,
    ExtendedQuoteNode,
    ExtendedTextNode,
    TKNode,
    ZWNJNode
} from '../../src/index.js';
import type {LexicalEditor} from 'lexical';

// Lexical creates nodes with `new Klass()` when it clones, configures or
// collaborates on them, so every constructor argument needs a default.
describe('Custom node constructors', function () {
    let editor: LexicalEditor;

    beforeEach(function () {
        editor = createHeadlessEditor({
            nodes: [
                HeadingNode,
                QuoteNode,
                AsideNode,
                AtLinkNode,
                AtLinkSearchNode,
                ExtendedHeadingNode,
                ExtendedQuoteNode,
                ExtendedTextNode,
                TKNode,
                ZWNJNode
            ],
            onError(e: Error) {
                throw e;
            }
        });
    });

    const inUpdate = <T>(fn: () => T): T => {
        let result: T | undefined;
        editor.update(() => {
            result = fn();
        }, {discrete: true});
        return result as T;
    };

    it('ExtendedTextNode defaults to empty text', function () {
        expect(inUpdate(() => new ExtendedTextNode().getTextContent())).toBe('');
    });

    it('TKNode defaults to empty text', function () {
        expect(inUpdate(() => new TKNode().getTextContent())).toBe('');
    });

    it('ZWNJNode defaults to a zero-width non-joiner', function () {
        expect(inUpdate(() => new ZWNJNode().getTextContent())).toBe('\u200c');
    });

    it('ExtendedHeadingNode defaults to h1', function () {
        expect(inUpdate(() => new ExtendedHeadingNode().getTag())).toBe('h1');
    });

    it('ExtendedQuoteNode and AsideNode take no data', function () {
        expect(inUpdate(() => new ExtendedQuoteNode().getType())).toBe('extended-quote');
        expect(inUpdate(() => new AsideNode().getType())).toBe('aside');
    });

    it('AtLinkNode defaults to no link format', function () {
        expect(inUpdate(() => new AtLinkNode().getLinkFormat())).toBe(null);
    });

    it('AtLinkSearchNode defaults to empty text and no placeholder', function () {
        expect(inUpdate(() => {
            const node = new AtLinkSearchNode();
            return [node.getTextContent(), node.getPlaceholder()];
        })).toEqual(['', null]);
    });
});
