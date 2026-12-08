// The theme of every Koenig editor. Lexical writes a text format's class into
// exported HTML, so the classes here are part of what a card field saves; the
// editor and the server have to write fields with the same theme.
export const CARD_FIELD_THEME = {
  paragraph: undefined,
  heading: {
    h1: undefined,
    h2: undefined,
    h3: undefined,
    h4: undefined,
    h5: undefined,
    h6: undefined,
  },
  quote: undefined,
  aside: undefined,
  list: {
    nested: {
      listitem: '!list-none',
    },
    ol: undefined,
    ul: undefined,
    listitem: undefined,
  },
  link: undefined,
  text: {
    bold: undefined,
    italic: 'italic',
    overflowed: undefined,
    hashtag: undefined,
    underline: 'underline',
    strikethrough: 'line-through',
    underlinestrikethrough: undefined,
    code: undefined,
  },
  code: undefined,
  blockCursor: 'kg-block-cursor',
  tkHighlighted: 'bg-lime-500 dark:bg-lime-800 py-1',
  atLink:
    'inline-block bg-grey-200/70 mx-[-.2rem] px-1 pb-[.2rem] leading-[1.4] rounded dark:bg-grey-950',
  atLinkSearch:
    'after:content-[attr(data-placeholder)] after:text-grey-500 dark:after:text-grey-600 min-w-[5px]',
  atLinkIcon: 'size-[1.5rem] stroke-[2.5] inline-block mx-1 mb-1 text-grey-600 dark:text-grey-500',
};
