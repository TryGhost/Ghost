import {$isTextNode, TextNode} from 'lexical';
import type {DOMConversionMap, DOMConversionOutput, LexicalNode, SerializedTextNode, TextFormatType} from 'lexical';

// Since the TextNode is foundational to all Lexical packages, including the
// plain text use case. Handling any rich text logic is undesirable. This creates
// the need to override the TextNode to handle serialization and deserialization
// of HTML/CSS styling properties to achieve full fidelity between JSON <-> HTML.
//
// https://lexical.dev/docs/concepts/serialization#handling-extended-html-styling

export class ExtendedTextNode extends TextNode {
    constructor(text = '', key?: string) {
        super(text, key);
    }

    static getType() {
        return 'extended-text';
    }

    static clone(node: ExtendedTextNode) {
        return new ExtendedTextNode(node.__text, node.__key);
    }

    static importDOM(): DOMConversionMap {
        return {
            span: () => ({
                conversion: convertSpanElement,
                priority: 1 as const
            })
        };
    }

    static importJSON(serializedNode: SerializedTextNode): ExtendedTextNode {
        return new ExtendedTextNode().updateFromJSON(serializedNode);
    }

    exportJSON() {
        const json = super.exportJSON();
        json.type = 'extended-text';
        return json;
    }

    isSimpleText(): boolean {
        return (
            (this.__type === 'text' || this.__type === 'extended-text') &&
            this.__mode === 0
        );
    }
}

export const extendedTextNodeReplacement = {replace: TextNode, with: (node: TextNode) => new ExtendedTextNode(node.__text), withKlass: ExtendedTextNode};

// Lexical reads a span's formats from its style, and applies only the nearest
// span's formats to the text inside it. Word puts each run's formats on an
// outer span, partly as classes, around an inner span with no formatting of its
// own, so Koenig reads a span's formats from its own style and classes and
// from its parent's. It replaces Lexical's own span conversion.
function convertSpanElement(span: HTMLElement): DOMConversionOutput {
    const formats = new Set([
        ...elementFormats(span),
        ...(span.parentElement ? elementFormats(span.parentElement) : [])
    ]);

    return {
        node: null,
        forChild: (lexicalNode: LexicalNode) => {
            if (!$isTextNode(lexicalNode)) {
                return lexicalNode;
            }
            for (const format of formats) {
                if (!lexicalNode.hasFormat(format)) {
                    lexicalNode.toggleFormat(format);
                }
            }
            return lexicalNode;
        }
    };
}

function elementFormats(element: HTMLElement): TextFormatType[] {
    const {fontWeight, fontStyle, verticalAlign} = element.style;
    const textDecoration = element.style.textDecoration.split(' ');
    const formats: TextFormatType[] = [];

    // Word and Google Docs use font-weight for bold text
    if (fontWeight === 'bold' || fontWeight === '700') {
        formats.push('bold');
    }
    if (fontStyle === 'italic') {
        formats.push('italic');
    }
    if (textDecoration.includes('underline')) {
        formats.push('underline');
    }
    // Word also marks strikethrough text with a "Strikethrough" class
    if (textDecoration.includes('line-through') || element.classList.contains('Strikethrough')) {
        formats.push('strikethrough');
    }
    // Word marks highlighted text with a "Highlight" class
    if (element.classList.contains('Highlight')) {
        formats.push('highlight');
    }
    // Google Docs uses vertical-align for subscript and superscript
    if (verticalAlign === 'sub') {
        formats.push('subscript');
    }
    if (verticalAlign === 'super') {
        formats.push('superscript');
    }

    return formats;
}
