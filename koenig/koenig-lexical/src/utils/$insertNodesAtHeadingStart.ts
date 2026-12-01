import {$createHeadingNode, $isHeadingNode} from '@lexical/rich-text';
import {$createTextNode, $getSelection, $isElementNode, $isParagraphNode, $isRangeSelection} from 'lexical';
import type {ElementNode, LexicalNode, PointType, RangeSelection} from 'lexical';
import type {HeadingNode} from '@lexical/rich-text';

export function $getPointBlock(point: PointType): ElementNode | undefined {
    const node = point.getNode();
    if ($isElementNode(node) && !node.isInline()) {
        return node;
    }
    return node.getParents().find(parent => !parent.isInline());
}

/**
 * Works around a Lexical 0.13 bug where inserting block nodes at offset 0 of a
 * non-empty heading loses the inserted content (fixed upstream in 0.47, facebook/lexical#8764).
 *
 * Returns false when the selection isn't at the start of a heading so callers fall back to
 * the default insertion.
 */
export function $insertNodesAtHeadingStart(selection: RangeSelection, nodes: LexicalNode[]): boolean {
    if (nodes.length === 0) {
        return false;
    }

    const startBlock = $getPointBlock(selection.isBackward() ? selection.focus : selection.anchor);
    if (!$isHeadingNode(startBlock) || startBlock.isEmpty()) {
        return false;
    }

    if (!selection.isCollapsed()) {
        selection.removeText();
    }

    const block = $getPointBlock(selection.anchor);
    if (!$isHeadingNode(block) || block.isEmpty() || selection.anchor.offset !== 0) {
        return false;
    }

    // a placeholder before the caret makes Lexical split the heading as it does mid-text
    const placeholder = $createTextNode('​');
    selection.insertNodes([placeholder]);

    const placeholderSelection = $getSelection();
    if (!$isRangeSelection(placeholderSelection)) {
        placeholder.remove();
        return false;
    }
    const headingTail = placeholder.getNextSiblings();
    placeholderSelection.insertNodes(nodes);
    $keepHeadingTailInHeading(block, headingTail);

    const placeholderBlock = placeholder.getParent();
    placeholder.remove();
    if (placeholderBlock?.isEmpty()) {
        placeholderBlock.remove();
    }

    return true;
}

// Lexical appends the text after the caret to the last pasted block. When that block was an
// empty paragraph the heading's text would become a paragraph, so move it back into a heading
function $keepHeadingTailInHeading(heading: HeadingNode, headingTail: LexicalNode[]) {
    const tailBlock = headingTail[0]?.getParent();
    if (!$isParagraphNode(tailBlock) || tailBlock.getFirstChild() !== headingTail[0]) {
        return;
    }

    const newHeading = $createHeadingNode(heading.getTag());
    newHeading.setFormat(heading.getFormatType());
    newHeading.setIndent(heading.getIndent());
    newHeading.setDirection(heading.getDirection());
    newHeading.append(...headingTail);
    tailBlock.insertAfter(newHeading);
    tailBlock.selectEnd();
}
