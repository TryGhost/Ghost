import {JSDOM} from 'jsdom';
import {$isParagraphNode, type LexicalNode} from 'lexical';
import {buildCallRenderer} from './build-call-renderer.js';

export {assertPrettifiedIncludes} from './assert-prettified-includes.js';
export {assertPrettifiesTo} from './assert-prettifies-to.js';
export {prettifyHTML} from './prettify-html.js';
export * as visibility from './visibility.js';

export function html(partials: TemplateStringsArray, ...params: unknown[]) {
    let output = '';
    for (let i = 0; i < partials.length; i++) {
        output += partials[i];
        if (i < partials.length - 1) {
            output += params[i];
        }
    }

    // Assertions handle formatting; constructing a DOM fixture stays synchronous.
    return output;
}

export const dom = new JSDOM();
export const callRenderer = buildCallRenderer(dom);

const parser = new dom.window.DOMParser();
export function createDocument(htmlString: string) {
    return parser.parseFromString(htmlString, 'text/html');
}

// Lexical's HTML import wraps a card that sits directly inside an unconverted
// block element, such as a bare <div> or <figure>, in a paragraph. Koenig's
// denest transform lifts the card out again when the nodes are inserted, so
// card import tests look inside that paragraph.
export function $unwrapParagraph(nodes: LexicalNode[]): LexicalNode[] {
    if (nodes.length === 1 && $isParagraphNode(nodes[0])) {
        return nodes[0].getChildren();
    }
    return nodes;
}
