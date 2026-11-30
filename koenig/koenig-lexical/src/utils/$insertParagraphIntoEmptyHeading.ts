import {$getPointBlock} from './$insertNodesAtHeadingStart';
import {$isDecoratorNode, $isElementNode, $isParagraphNode} from 'lexical';
import {$isHeadingNode} from '@lexical/rich-text';
import type {LexicalNode, RangeSelection} from 'lexical';

/**
 * Lexical replaces an empty heading with a pasted paragraph, losing the heading format.
 * Keeps the heading when exactly one paragraph of inline content is pasted into it.
 *
 * Returns false for any other paste so callers fall back to the default insertion.
 */
export function $insertParagraphIntoEmptyHeading(selection: RangeSelection, nodes: LexicalNode[]): boolean {
    if (nodes.length !== 1 || !selection.isCollapsed()) {
        return false;
    }

    const [paragraph] = nodes;
    if (!$isParagraphNode(paragraph) || paragraph.isEmpty()) {
        return false;
    }

    const children = paragraph.getChildren();
    if (children.some(child => ($isElementNode(child) || $isDecoratorNode(child)) && !child.isInline())) {
        return false;
    }

    const block = $getPointBlock(selection.anchor);
    if (!$isHeadingNode(block) || !block.isEmpty()) {
        return false;
    }

    selection.insertNodes(children);
    return true;
}
