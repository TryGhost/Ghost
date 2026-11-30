import {$createTextNode, $getSelection, $isElementNode, $isRangeSelection} from 'lexical';
import {$isHeadingNode} from '@lexical/rich-text';
import type {ElementNode, LexicalNode, PointType, RangeSelection} from 'lexical';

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
    placeholderSelection.insertNodes(nodes);

    const placeholderBlock = placeholder.getParent();
    placeholder.remove();
    if (placeholderBlock?.isEmpty()) {
        placeholderBlock.remove();
    }

    return true;
}
