import { HeadingNode } from '@lexical/rich-text';
import { LinkNode } from '@lexical/link';
import { ListItemNode, ListNode } from '@lexical/list';
import {
  ExtendedHeadingNode,
  ExtendedTextNode,
  TKNode,
  extendedHeadingNodeReplacement,
  extendedTextNodeReplacement,
} from '@tryghost/kg-default-nodes';
import type { Klass, LexicalNode, LexicalNodeReplacement } from 'lexical';

// The nodes a card field's content can be made of. Each set is one constant,
// because the codec keeps one editor per set.
export type CardFieldNodes = ReadonlyArray<Klass<LexicalNode> | LexicalNodeReplacement>;

// Text and links. Fields use the main editor's text node, so that content
// copied in one parses in the other and is pasted in Lexical's own format.
export const MINIMAL_NODES: CardFieldNodes = [
  ExtendedTextNode,
  extendedTextNodeReplacement,
  LinkNode,
  TKNode,
];

// Text, links and lists
export const BASIC_NODES: CardFieldNodes = [
  ExtendedTextNode,
  extendedTextNodeReplacement,
  ListNode,
  ListItemNode,
  LinkNode,
  TKNode,
];

// The call to action's text also allows headings. HeadingNode is replaced as
// in the main editor, so headings copied there paste here.
export const CTA_TEXT_NODES: CardFieldNodes = [
  ...BASIC_NODES,
  HeadingNode,
  ExtendedHeadingNode,
  extendedHeadingNodeReplacement,
];
