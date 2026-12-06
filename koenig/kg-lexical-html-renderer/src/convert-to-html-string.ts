import {$getRoot, $isElementNode, $isLineBreakNode, $isParagraphNode, $isTextNode} from 'lexical';
import {$isLinkNode} from '@lexical/link';
import {$isKoenigCard} from '@tryghost/kg-default-nodes';
import TextContent from './utils/TextContent.js';
import elementTransformers from './transformers/index.js';
import type {ElementNode, LexicalEditor, LexicalNode} from 'lexical';
import type {RendererOptions} from './types.js';

export default function $convertToHtmlString(editor: LexicalEditor, options: RendererOptions = {}): string {
    const output: string[] = [];
    const children: LexicalNode[] = $getRoot().getChildren();

    options.usedIdAttributes = options.usedIdAttributes || {};

    for (const child of children) {
        const result = exportTopLevelElementOrDecorator(child, editor, options);

        if (result !== null) {
            output.push(result);
        }
    }

    // Koenig keeps a blank paragraph at the end of a doc but we want to
    // make sure it doesn't get rendered
    const lastChild = children[children.length - 1];
    if (lastChild && $isParagraphNode(lastChild) && lastChild.getTextContent().trim() === '') {
        output.pop();
    }

    return output.join('');
}

function exportTopLevelElementOrDecorator(node: LexicalNode, editor: LexicalEditor, options: RendererOptions): string | null {
    if ($isKoenigCard(node)) {
        const {element, type} = node.exportDOM(editor, options);

        switch (type) {
        case 'inner':
            return getElementInnerHTML(element);
        case 'value':
            if (element && 'value' in element && typeof element.value === 'string') {
                return element.value;
            }

            return '';
        default:
            return getElementOuterHTML(element);
        }
    }

    if ($isElementNode(node)) {
        // note: unsure why this type isn't being picked up from the import
        for (const transformer of elementTransformers) {
            if (transformer.export !== null) {
                const result = transformer.export(node, options, _node => exportChildren(_node, options));

                if (result !== null) {
                    return result;
                }
            }
        }
    }

    return $isElementNode(node) ? exportChildren(node, options) : null;
}

function exportChildren(node: ElementNode, options: RendererOptions): string {
    const output = [];
    const children = node.getChildren();

    const textContent = new TextContent(exportChildren, options);

    for (const child of children) {
        if (!textContent.isEmpty() && !$isLineBreakNode(child) && !$isTextNode(child) && !$isLinkNode(child)) {
            output.push(textContent.render());
            textContent.clear();
        }

        if ($isLineBreakNode(child) || $isTextNode(child) || $isLinkNode(child)) {
            textContent.addNode(child);
        } else if ($isElementNode(child)) {
            output.push(exportChildren(child, options));
        }
    }

    if (!textContent.isEmpty()) {
        output.push(textContent.render());
    }

    return output.join('');
}

type ExportedElement = HTMLElement | DocumentFragment | Text | null;

function isDocumentFragment(element: ExportedElement): element is DocumentFragment {
    return element !== null && element.nodeType === element.DOCUMENT_FRAGMENT_NODE;
}

// Lexical lets exportDOM return a DocumentFragment, whose HTML is that of its
// children, inside and out
function getFragmentHTML(fragment: DocumentFragment): string {
    const container = fragment.ownerDocument.createElement('div');
    container.append(fragment.cloneNode(true));
    return container.innerHTML;
}

function getElementInnerHTML(element: ExportedElement): string {
    if (isDocumentFragment(element)) {
        return getFragmentHTML(element);
    }

    if (element && 'innerHTML' in element) {
        return element.innerHTML;
    }

    return '';
}

function getElementOuterHTML(element: ExportedElement): string {
    if (isDocumentFragment(element)) {
        return getFragmentHTML(element);
    }

    if (element && 'outerHTML' in element) {
        return element.outerHTML;
    }

    return '';
}
