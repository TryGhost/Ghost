import Portal from '../components/ui/Portal';
import React from 'react';
import emojiData from '@emoji-mart/data';
import trackEvent from '../utils/analytics';
import useTypeaheadTriggerMatch from '../hooks/useTypeaheadTriggerMatch';
import {$createTextNode, $getSelection, $isRangeSelection, $isTextNode, COMMAND_PRIORITY_CRITICAL, COMMAND_PRIORITY_HIGH, KEY_DOWN_COMMAND} from 'lexical';
import {LexicalTypeaheadMenuPlugin} from '@lexical/react/LexicalTypeaheadMenuPlugin';
import {SearchIndex, init} from 'emoji-mart';
import {mergeRegister} from '@lexical/utils';
import {useIsDocumentEditable} from '../hooks/useIsDocumentEditable';
import {useLexicalComposerContext} from '@lexical/react/LexicalComposerContext';
import type {MenuTextMatch} from '@lexical/react/LexicalTypeaheadMenuPlugin';
import type {RangeSelection, TextNode} from 'lexical';

init({data: emojiData});

const EmojiMenuItem = function ({index, isSelected, onClick, onMouseEnter, emoji}) {
    // we need to manually set this unless we import the MenuOption type and extend it (see LexicalTypeaheadMenuPlugin)
    const ref = React.useRef(null);
    emoji.ref = ref;
    return (
        <li
            key={emoji.id}
            ref={emoji.ref}
            aria-selected={isSelected}
            className={`mb-0 flex cursor-pointer items-center gap-2 whitespace-nowrap rounded-md px-2 py-1 font-sans text-sm leading-[1.65] tracking-wide text-grey-800 dark:text-grey-200 ${isSelected ? 'bg-grey-100 text-grey-900 dark:bg-grey-900 dark:text-white' : ''}`}
            data-testid={'emoji-option-' + index}
            id={'emoji-option-' + index}
            role="option"
            tabIndex={-1}
            onClick={onClick}
            onMouseEnter={onMouseEnter}
        >
            <span className="font-serif text-lg">{emoji.skins[0].native}</span>
            <span className="truncate">{emoji.id}</span>
        </li>
    );
};

interface TypedQuery {
    match: MenuTextMatch;
    startNode: TextNode;
    startOffset: number;
    endNode: TextNode;
    endOffset: number;
}

// Finds the emoji query typed before a caret, such as ":tac". The query comes
// from the editor's text, because the typeahead menu's copy of it is a render
// behind and can miss the last keys typed. The menu splits the query into a
// text node of its own before an emoji is picked, so the text before the caret
// spans the text nodes before it.
function $findTypedQuery(selection: RangeSelection, triggerFn: (text: string) => MenuTextMatch | null): TypedQuery | null {
    if (!selection.isCollapsed() || selection.anchor.type !== 'text') {
        return null;
    }

    const endNode = selection.anchor.getNode() as TextNode;
    const endOffset = selection.anchor.offset;
    const nodes: TextNode[] = [endNode];
    let text = endNode.getTextContent().slice(0, endOffset);
    let previous = endNode.getPreviousSibling();
    while ($isTextNode(previous) && previous.isSimpleText()) {
        nodes.unshift(previous);
        text = previous.getTextContent() + text;
        previous = previous.getPreviousSibling();
    }

    const match = triggerFn(text);
    if (!match) {
        return null;
    }

    let startOffset = text.length - match.replaceableString.length;
    let startNode = nodes[0];
    for (const node of nodes) {
        startNode = node;
        if (startOffset <= node.getTextContentSize()) {
            break;
        }
        startOffset -= node.getTextContentSize();
    }

    return {match, startNode, startOffset, endNode, endOffset};
}

// Inserts an emoji in the caret's format, in place of the typed query if there is one
function $insertEmoji(selection: RangeSelection, query: TypedQuery | null, emoji: string) {
    const format = selection.format;
    if (query) {
        selection.setTextNodeRange(query.startNode, query.startOffset, query.endNode, query.endOffset);
    }

    const emojiNode = $createTextNode(emoji);
    emojiNode.setFormat(format);
    selection.insertNodes([emojiNode]);
}

export function EmojiPickerPlugin() {
    const [editor] = useLexicalComposerContext();
    const isEditable = useIsDocumentEditable();
    const [queryString, setQueryString] = React.useState(null);
    const [searchResults, setSearchResults] = React.useState([]);

    const checkForTriggerMatch = useTypeaheadTriggerMatch(':', {minLength: 1});

    // handle exact match typed like :emoji:
    //  the typeahead menu does not account for exact matches/closing characters
    React.useEffect(() => {
        return mergeRegister(
            editor.registerCommand(
                KEY_DOWN_COMMAND,
                (event) => {
                    if (event.key !== ':') {
                        return false;
                    }

                    const selection = $getSelection();
                    if (!$isRangeSelection(selection)) {
                        return false;
                    }

                    const query = $findTypedQuery(selection, checkForTriggerMatch);
                    const emoji = query && emojiData.emojis[query.match.matchingString];
                    if (!emoji || query.endNode.hasFormat('code')) {
                        return false;
                    }

                    event.preventDefault();
                    $insertEmoji(selection, query, emoji.skins[0].native);

                    trackEvent('Emoji Inserted', {method: 'completed'});
                    return true;
                },
                COMMAND_PRIORITY_HIGH
            ),
        );
    }, [editor, checkForTriggerMatch]);

    React.useEffect(() => {
        if (!queryString) {
            setSearchResults([]);
            return;
        }

        async function searchEmojis() {
            let filteredEmojis = [];
            if ([')','-)'].includes(queryString)) {
                filteredEmojis = await SearchIndex.search('smile');
            } else if (['(','-('].includes(queryString)) {
                filteredEmojis = await SearchIndex.search('frown');
            } else {
                filteredEmojis = await SearchIndex.search(queryString);
            }
            setSearchResults(filteredEmojis ?? []);
        }

        searchEmojis();
    }, [queryString]);

    // the menu gives the query as it last rendered it, which can be short of
    // what's typed, so this replaces the query found in the editor instead
    const onEmojiSelect = React.useCallback((selectedOption, _queryNode, closeMenu) => {
        editor.update(() => {
            const selection = $getSelection();

            if (!$isRangeSelection(selection) || selectedOption === null) {
                return;
            }

            const query = $findTypedQuery(selection, checkForTriggerMatch);
            $insertEmoji(selection, query, selectedOption.skins[0].native);

            closeMenu();

            trackEvent('Emoji Inserted', {method: 'selected'});
        });
    }, [editor, checkForTriggerMatch]);

    // close menu on escape
    React.useEffect(() => {
        const handleKeyDown = (event) => {
            if (event.key === 'Escape') {
                setSearchResults([]);
            }
        };
        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    });

    function getPositionStyles() {
        const selectedRange = window.getSelection().getRangeAt(0);
        const rangeRect = selectedRange.getBoundingClientRect();

        return {
            marginTop: `${rangeRect.height}px`
        };
    }

    // picking an emoji changes the document, so a menu open when the editor goes read-only closes
    if (!isEditable) {
        return null;
    }

    return (
        <LexicalTypeaheadMenuPlugin
            // an open menu handles Enter, Tab, Escape and the arrow keys before the editors' own handlers
            commandPriority={COMMAND_PRIORITY_CRITICAL}
            menuRenderFn={(
                anchorElementRef,
                {selectedIndex, selectOptionAndCleanUp, setHighlightedIndex}
            ) => {
                if (anchorElementRef.current === null || searchResults.length === 0) {
                    return null;
                }
                return (
                    <Portal className="w-[240px]" to={anchorElementRef.current}>
                        <ul className="relative z-10 max-h-[214px] select-none scroll-p-2 list-none overflow-y-auto rounded-md bg-white p-1  shadow-md dark:bg-grey-950" data-testid="emoji-menu" style={getPositionStyles()}>
                            {searchResults.map((emoji, index) => (
                                <div key={emoji.id}>
                                    <EmojiMenuItem
                                        emoji={emoji}
                                        index={index}
                                        isSelected={selectedIndex === index}
                                        onClick={(event) => {
                                            setHighlightedIndex(index);
                                            selectOptionAndCleanUp(emoji);
                                            event.stopPropagation();
                                            event.preventDefault();
                                        }}
                                        onMouseEnter={() => {
                                            setHighlightedIndex(index);
                                        }}
                                    />
                                </div>
                            ))}
                        </ul>
                    </Portal>
                );
            }}
            options={searchResults}
            triggerFn={checkForTriggerMatch}
            onQueryChange={setQueryString}
            onSelectOption={onEmojiSelect}
        />
    );
}

export default EmojiPickerPlugin;
