import {HeadingNode} from '@lexical/rich-text';
import type {HeadingTagType, SerializedHeadingNode} from '@lexical/rich-text';
import type {DOMConversion, DOMConversionMap} from 'lexical';

// Since the HeadingNode is foundational to Lexical rich-text, only using a
// custom HeadingNode is undesirable as it means every package would need to
// be updated to work with the custom node. Instead we can use Lexical's node
// override/replacement mechanism to extend the default with our custom parsing
// logic.
//
// https://lexical.dev/docs/concepts/serialization#handling-extended-html-styling

export class ExtendedHeadingNode extends HeadingNode {
    constructor(tag: HeadingTagType = 'h1', key?: string) {
        super(tag, key);
    }

    static getType() {
        return 'extended-heading';
    }

    static clone(node: ExtendedHeadingNode) {
        return new ExtendedHeadingNode(node.__tag, node.__key);
    }

    // Lexical's HeadingNode, which Koenig registers alongside, imports h1-h6
    // and Google Docs titles.
    static importDOM(): DOMConversionMap {
        return {
            p: convertWordHeadingParagraph
        };
    }

    static importJSON(serializedNode: SerializedHeadingNode): ExtendedHeadingNode {
        return new ExtendedHeadingNode().updateFromJSON(serializedNode);
    }

    exportJSON() {
        const json = super.exportJSON();
        json.type = 'extended-heading';
        return json;
    }
}

export const extendedHeadingNodeReplacement = {replace: HeadingNode, with: (node: HeadingNode) => new ExtendedHeadingNode(node.__tag), withKlass: ExtendedHeadingNode};

// Word uses paragraphs with role="heading" to represent headings and an
// aria-level="x" to represent the heading level
function convertWordHeadingParagraph(p: HTMLElement): DOMConversion | null {
    const level = p.getAttribute('role') === 'heading' ? parseInt(p.getAttribute('aria-level') ?? '', 10) : NaN;
    if (!(level > 0 && level < 7)) {
        return null;
    }

    return {
        conversion: () => ({
            node: new ExtendedHeadingNode(`h${level}` as HeadingTagType)
        }),
        priority: 1 as const
    };
}
