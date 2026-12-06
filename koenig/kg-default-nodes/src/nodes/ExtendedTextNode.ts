import {$isTextNode, TEXT_TYPE_TO_FORMAT, TextNode} from 'lexical';
import type {DOMConversionFn, DOMConversionMap, DOMConversionOutput, LexicalNode, SerializedTextNode, TextFormatType} from 'lexical';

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
        const conversions: DOMConversionMap = {
            span: () => ({
                conversion: convertSpanElement,
                priority: 1 as const
            })
        };
        for (const tag of TEXT_FORMAT_ELEMENTS) {
            conversions[tag] = (element: HTMLElement) => {
                const lexicalConversion = TextNode.importDOM?.()?.[tag]?.(element);
                if (!lexicalConversion) {
                    return null;
                }
                return {
                    conversion: withoutCaseFormats(lexicalConversion.conversion),
                    priority: 1 as const
                };
            };
        }
        return conversions;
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

// Lexical reads text-transform into uppercase, lowercase and capitalize
// formats. Koenig's editors don't show these case formats and have no control
// or shortcut to remove one, so the only way to fix the text would be to retype
// it. HTML import and paste drop them.
const CASE_FORMATS = (['uppercase', 'lowercase', 'capitalize'] satisfies TextFormatType[])
    .reduce((mask, format) => mask | TEXT_TYPE_TO_FORMAT[format], 0);

// The inline elements Lexical's own text node reads formats from, other than
// spans, which Koenig converts itself
const TEXT_FORMAT_ELEMENTS = ['b', 'code', 'em', 'i', 'mark', 's', 'strong', 'sub', 'sup', 'u'];

// Runs Lexical's conversion for a text format element, then clears the case
// formats from the text inside it
function withoutCaseFormats(conversion: DOMConversionFn): DOMConversionFn {
    return (element: HTMLElement) => {
        const output = conversion(element);
        const forChild = output?.forChild;
        if (!output || !forChild) {
            return output;
        }
        return {
            ...output,
            forChild: (lexicalNode, parentLexicalNode) => {
                const node = forChild(lexicalNode, parentLexicalNode);
                if ($isTextNode(node) && (node.getFormat() & CASE_FORMATS)) {
                    node.setFormat(node.getFormat() & ~CASE_FORMATS);
                }
                return node;
            }
        };
    };
}

// Lexical reads a span's formats from its style only. Word also marks
// strikethrough and highlighted runs with classes, and puts formats such as a
// heading style's italic on the paragraph around a run's spans, so Koenig's
// span conversion reads a span's own style and classes and its parent's. It
// replaces Lexical's own span conversion.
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
