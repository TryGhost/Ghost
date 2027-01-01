import {TextNode} from 'lexical';

const ZWNJ = '\u200c';

// This is used in places where we need an extra cursor position at the
// beginning of an element node as it prevents Lexical normalizing the
// cursor position to the end of the previous node. Its text is the zero-width
// non-joiner the browser renders, so a caret after it is a valid point.
export class ZWNJNode extends TextNode {
    static getType() {
        return 'zwnj';
    }

    static clone(node: ZWNJNode) {
        return new ZWNJNode(node.__text, node.__key);
    }

    constructor(text = ZWNJ, key?: string) {
        super(text, key);
    }

    exportJSON() {
        return {
            ...super.exportJSON(),
            type: 'zwnj',
            version: 1
        };
    }

    isToken() {
        return true;
    }
}

export function $createZWNJNode() {
    return new ZWNJNode();
}

export function $isZWNJNode(node: unknown): node is ZWNJNode {
    return node instanceof ZWNJNode;
}
