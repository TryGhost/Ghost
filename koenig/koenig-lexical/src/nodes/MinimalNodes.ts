import {ExtendedTextNode, TKNode, extendedTextNodeReplacement} from '@tryghost/kg-default-nodes';
import {LinkNode} from '@lexical/link';

// Nested editors use the main editor's text node, so that content copied in one
// editor parses in the other and is pasted in Lexical's own format
const MINIMAL_NODES = [
    ExtendedTextNode,
    extendedTextNodeReplacement,
    LinkNode,
    TKNode
];

export default MINIMAL_NODES;
