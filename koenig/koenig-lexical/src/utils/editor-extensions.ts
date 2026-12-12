import {NormalizeTripleClickSelectionExtension} from '@lexical/extension';

// Editor behaviour that Lexical provides only as extensions, which every Koenig
// editor is built with. RichTextPlugin registers rich text the older way, which
// leaves this out: without it a triple click selects into the start of the next
// block, so typing over the selection merges that block into the paragraph.
export const KOENIG_EDITOR_EXTENSIONS = [NormalizeTripleClickSelectionExtension];
