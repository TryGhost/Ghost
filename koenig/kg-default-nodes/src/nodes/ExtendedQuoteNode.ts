import {QuoteNode} from '@lexical/rich-text';
import type {SerializedQuoteNode} from '@lexical/rich-text';
import {$createLineBreakNode, $isElementNode, $isParagraphNode} from 'lexical';
import type {ElementNode, LexicalNode} from 'lexical';

// Since the QuoteNode is foundational to Lexical rich-text, only using a
// custom QuoteNode is undesirable as it means every package would need to
// be updated to work with the custom node. Instead we can use Lexical's node
// override/replacement mechanism to extend the default with our custom parsing
// logic.
//
// https://lexical.dev/docs/concepts/serialization#handling-extended-html-styling

export class ExtendedQuoteNode extends QuoteNode {
    constructor(key?: string) {
        super(key);
    }

    static getType() {
        return 'extended-quote';
    }

    static clone(node: ExtendedQuoteNode) {
        return new ExtendedQuoteNode(node.__key);
    }

    static importDOM() {
        const importers = QuoteNode.importDOM();
        return {
            ...importers,
            blockquote: convertBlockquoteElement
        };
    }

    static importJSON(serializedNode: SerializedQuoteNode): ExtendedQuoteNode {
        const node = new ExtendedQuoteNode();
        node.setFormat(serializedNode.format);
        node.setIndent(serializedNode.indent);
        node.setDirection(serializedNode.direction);
        return node;
    }

    exportJSON() {
        const json = super.exportJSON();
        json.type = 'extended-quote';
        return json;
    }

    /* c8 ignore start */
    extractWithChild() {
        return true;
    }
    /* c8 ignore end */
}

export const extendedQuoteNodeReplacement = {replace: QuoteNode, with: () => new ExtendedQuoteNode(), withKlass: ExtendedQuoteNode};

function convertBlockquoteElement() {
    return {
        conversion: () => {
            const node = new ExtendedQuoteNode();
            return {
                node,
                after: (childNodes: LexicalNode[]) => {
                    // Blockquotes can have nested paragraphs. In our original mobiledoc
                    // editor we parsed all of the nested paragraphs into a single blockquote
                    // separating each paragraph with two line breaks. We replicate that
                    // here so we don't have a breaking change in conversion behaviour.
                    const newChildNodes: LexicalNode[] = [];

                    childNodes.forEach((child: LexicalNode) => {
                        if ($isParagraphNode(child)) {
                            if (newChildNodes.length > 0) {
                                newChildNodes.push($createLineBreakNode());
                                newChildNodes.push($createLineBreakNode());
                            }

                            newChildNodes.push(...$getInlineChildren(child));
                        } else {
                            newChildNodes.push(child);
                        }
                    });

                    return newChildNodes;
                }
            };
        },
        priority: 1 as const
    };
}

// Lexical's HTML import wraps the text of a paragraph nested inside another
// block in a temporary block node, which it removes once the import finishes
// and replaces with a line break wherever two of them end up side by side.
// Moving those wrappers into the quote would add line breaks of their own, so
// take their contents instead.
function $getInlineChildren(element: ElementNode): LexicalNode[] {
    return element.getChildren().flatMap((child) => {
        if ($isElementNode(child) && !child.isInline()) {
            return $getInlineChildren(child);
        }
        return [child];
    });
}
