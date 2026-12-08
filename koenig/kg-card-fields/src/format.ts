// Identifies the shape of the shared document. Editors can only share a
// document if they agree on how nodes and card fields are laid out in it, so
// a server refuses a browser whose format differs. The first part changes
// when CARD_FIELDS or the layout of a field in the document changes; the
// second is the Lexical version, whose Yjs binding decides the rest.
export const COLLABORATION_FORMAT = '1-0.54.0';
