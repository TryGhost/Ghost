import {ExtendedTextNode, TKNode, extendedTextNodeReplacement} from '@tryghost/kg-default-nodes';
import {LinkNode} from '@lexical/link';
import {ListItemNode, ListNode} from '@lexical/list';

// Nested editors use the main editor's text node, so that content copied in one
// editor parses in the other and is pasted in Lexical's own format
const BASIC_NODES = [
    ExtendedTextNode,
    extendedTextNodeReplacement,
    ListNode,
    ListItemNode,
    LinkNode,
    TKNode
];

export default BASIC_NODES;
