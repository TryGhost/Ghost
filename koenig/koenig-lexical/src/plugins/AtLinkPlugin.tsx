import KoenigComposerContext from '../context/KoenigComposerContext';
import Portal from '../components/ui/Portal';
import React from 'react';
import trackEvent from '../utils/analytics';
import {
    $createAtLinkNode,
    $createAtLinkSearchNode,
    $createZWNJNode,
    $isAtLinkNode,
    $isAtLinkSearchNode,
    $isZWNJNode,
    AtLinkNode,
    AtLinkSearchNode
} from '@tryghost/kg-default-nodes';
import {$createBookmarkNode} from '../nodes/BookmarkNode';
import {$createLinkNode} from '@lexical/link';
import {
    $createTextNode,
    $getSelection,
    $isRangeSelection,
    $isTextNode,
    COMMAND_PRIORITY_HIGH,
    DELETE_CHARACTER_COMMAND,
    FORMAT_ELEMENT_COMMAND,
    FORMAT_TEXT_COMMAND,
    KEY_ESCAPE_COMMAND,
    PASTE_COMMAND
} from 'lexical';
import {$dfs, $insertFirst, mergeRegister} from '@lexical/utils';
import {$getSelectedCardField} from '../utils/card-fields';
import {AtLinkResultsPopup} from '../components/ui/AtLinkResultsPopup';
import {isDocumentEditable, useIsDocumentEditable, useResetWhenReadOnly} from '../hooks/useIsDocumentEditable';
import {isInternalUrl} from '../utils/isInternalUrl';
import {useLexicalComposerContext} from '@lexical/react/LexicalComposerContext';
import {useSearchLinks} from '../hooks/useSearchLinks';
import type {LexicalNode} from 'lexical';

function $removeAtLink(node, {focus = false} = {}) {
    if (!$isAtLinkNode(node)) {

        console.warn('$removeAtLink called on a non-at-link node', node);
        return;
    }

    const searchNode = node.getChildAtIndex(1);

    const textNode = $createTextNode('@' + searchNode.getTextContent());
    textNode.setFormat(node.getLinkFormat());
    node.replace(textNode);

    if (focus) {
        textNode.selectEnd();
    }
}

// The at-link node holding the cursor: the cursor can be on the at-link node
// itself, on its ZWNJ or in its search node
function $getAtLinkNodeAt(node: LexicalNode) {
    if ($isAtLinkNode(node)) {
        return node;
    }
    const parent = node.getParent();
    return $isAtLinkNode(parent) ? parent : null;
}

function noResultOptions() {
    return [{
        label: 'No results found'
    }];
}

// Manages at-link search nodes and display of the search results panel when appropriate
export const KoenigAtLinkPlugin = ({searchLinks, siteUrl}) => {
    const [editor] = useLexicalComposerContext();
    const isEditable = useIsDocumentEditable();
    const [focusedAtLinkNode, setFocusedAtLinkNode] = React.useState(null);
    const [query, setQuery] = React.useState('');
    const searchOptions = React.useMemo(() => ({noResultOptions}), []);

    // results wait for the editor's next update with the cursor in the search: shown
    // as soon as it is editable, they would take Enter from wherever focus is by then
    useResetWhenReadOnly(() => {
        setFocusedAtLinkNode(null);
        setQuery('');
    });
    const {isSearching, listOptions} = useSearchLinks(query, searchLinks, searchOptions);

    // register an event listener to detect '@' character being typed
    // - we only ever want to convert an '@' to an at-link node when it's typed
    //   so a native event listener makes more sense than a lexical update listener
    //   that would need to constantly compare against current and previous states
    // - '@' must be preceded by beginning of line, whitespace, or br
    // - '@' must be followed by whitespace, end of line, or br
    React.useEffect(() => {
        const rootElement = editor.getRootElement();

        const handleAtInsert = (event) => {
            if (event.isComposing) {
                return;
            }

            if (event.inputType === 'insertText' && event.data === '@') {
                let replaceAt = false;

                editor.getEditorState().read(() => {
                    // get the current selection
                    const selection = $getSelection();
                    if (!$isRangeSelection(selection) || !selection.isCollapsed()) {
                        return;
                    }

                    // a card field has no link search, so an @ there is text
                    if ($getSelectedCardField(selection)) {
                        return;
                    }

                    const anchor = selection.anchor;
                    if (anchor.type !== 'text') {
                        return;
                    }

                    const anchorNode = anchor.getNode();
                    if (!anchorNode.isSimpleText()) {
                        return;
                    }

                    let anchorOffset = anchor.offset;
                    let textBeforeAnchor = anchorNode.getTextContent().slice(0, anchorOffset);
                    let textAfterAnchor = anchorNode.getTextContent().slice(anchorOffset);

                    // adjust before/after text if we're immediately preceded/followed by a text node
                    // because that content needs to be accounted for in our regex match
                    const prevSibling = anchorNode.getPreviousSibling();
                    const nextSibling = anchorNode.getNextSibling();

                    if (anchorOffset === 0 && $isTextNode(prevSibling)) {
                        textBeforeAnchor = prevSibling.getTextContent();
                    }

                    if (anchorOffset === anchorNode.getTextContent().length && $isTextNode(nextSibling)) {
                        textAfterAnchor = nextSibling.getTextContent();
                    }

                    const textBeforeRegExp = /(^|\s)@$/;
                    const textAfterRegExp = /^($|\s|\.)/;

                    if (
                        textBeforeRegExp.test(textBeforeAnchor)
                        && textAfterRegExp.test(textAfterAnchor)
                    ) {
                        replaceAt = true;
                    }
                });

                if (replaceAt) {
                    editor.update(() => {
                        // selection should now be where the '@' character was
                        const selection = $getSelection();

                        // store current node's format so it can be re-applied to the eventual link node
                        const linkFormat = selection.anchor.getNode().getFormat();

                        // delete the '@' character
                        selection.deleteCharacter(true);

                        // prep the at-link node
                        const atLinkNode = $createAtLinkNode();
                        atLinkNode.setLinkFormat(linkFormat);
                        const zwnjNode = $createZWNJNode();
                        atLinkNode.append(zwnjNode);
                        const atLinkSearchNode = $createAtLinkSearchNode('');
                        atLinkNode.append(atLinkSearchNode);

                        // insert it
                        selection.insertNodes([atLinkNode]);

                        // put the cursor at the start of the search, after the ZWNJ; typed
                        // text goes into a new text node that the transform below moves into
                        // the search node
                        zwnjNode.select(1, 1);
                    });
                }
            }
        };

        // weirdly the 'input' event doesn't fire for the first character typed in a paragraph
        const handleAtBeforeInput = (event) => {
            if (event.inputType === 'insertText' && event.data === '@') {
                editor.update(() => {
                    const selection = $getSelection();
                    if ($isRangeSelection(selection) && selection.isCollapsed() && !selection.anchor.getNode().getPreviousSibling()) {
                        handleAtInsert(event);
                    }
                });
            }
        };

        rootElement.addEventListener('input', handleAtInsert);
        rootElement.addEventListener('beforeinput', handleAtBeforeInput);

        return () => {
            rootElement.removeEventListener('input', handleAtInsert);
            rootElement.removeEventListener('beforeinput', handleAtBeforeInput);
        };
    }, [editor]);

    // register an update listener
    // - update plugin state with a focused at-link node
    // - update plugin state with search query based on at-link-search node text content
    // - remove at-link nodes when they don't have focus (i.e. using arrow keys to move out of them)
    React.useEffect(() => {
        return editor.registerUpdateListener(() => {
            // do nothing if we're in the middle of composing text
            if (editor.isComposing()) {
                return;
            }

            // a selection change is an update too, and a read-only document keeps its unfinished search
            if (!isDocumentEditable(editor)) {
                return;
            }

            editor.update(() => {
                const atLinkNodes = $dfs().map(({node}) => node).filter($isAtLinkNode);
                const selection = $getSelection();

                // we don't have a normal selection so we don't have a cursor inside
                // an at-link node, remove all of them
                if (!$isRangeSelection(selection)) {
                    atLinkNodes.forEach($removeAtLink);
                    setFocusedAtLinkNode(null);
                    setQuery('');
                    return;
                }

                // we have a collapsed selection, remove any at-link nodes that don't have focus
                // handles cursor movement out of at-link nodes
                if (selection.isCollapsed()) {
                    const anchorNode = selection.anchor.getNode();
                    const selectedAtLinkNode = $getAtLinkNodeAt(anchorNode);

                    atLinkNodes.forEach((atLinkNode) => {
                        if (atLinkNode !== selectedAtLinkNode) {
                            $removeAtLink(atLinkNode);
                        }
                    });

                    if (selectedAtLinkNode) {
                        // search node is focused, update our search query
                        setFocusedAtLinkNode(selectedAtLinkNode);

                        // at-link nodes always have a ZWNJ node followed by an at-link-search node
                        const searchNode = selectedAtLinkNode.getChildAtIndex(1);
                        const searchNodeText = searchNode?.getTextContent?.();

                        setQuery(searchNodeText);

                        // keep the cursor after the ZWNJ, at the start of the search
                        if ($isZWNJNode(anchorNode) && selection.anchor.offset === 0) {
                            anchorNode.select(1, 1);
                        }
                    } else {
                        // search node isn't focused, reset plugin state
                        setFocusedAtLinkNode(null);
                        setQuery('');
                    }

                    return;
                }

                // TODO: prevent range selection spanning outside of at-link node
            });
        });
    }, [editor]);

    // register some command handlers to avoid certain actions happening whilst
    // an at-link-search node is focused
    React.useEffect(() => {
        function $skipFormatCommandIfNeeded() {
            const selection = $getSelection();
            return $isRangeSelection(selection) && $getAtLinkNodeAt(selection.anchor.getNode()) !== null;
        }

        return mergeRegister(
            // revert to '@' when pressing escape with a focused at-link node
            editor.registerCommand(
                KEY_ESCAPE_COMMAND,
                () => {
                    const selection = $getSelection();
                    const atLinkNode = $isRangeSelection(selection) ? $getAtLinkNodeAt(selection.anchor.getNode()) : null;
                    if (atLinkNode) {
                        $removeAtLink(atLinkNode, {focus: true});
                        return true;
                    }
                    return false;
                },
                COMMAND_PRIORITY_HIGH
            ),
            // revert to '@' when backspacing at the start of the search or deleting at its end
            editor.registerCommand(
                DELETE_CHARACTER_COMMAND,
                (isBackward) => {
                    const selection = $getSelection();
                    if (!$isRangeSelection(selection) || !selection.isCollapsed()) {
                        return false;
                    }

                    const anchorNode = selection.anchor.getNode();
                    const atLinkNode = $getAtLinkNodeAt(anchorNode);
                    if (!atLinkNode) {
                        return false;
                    }

                    // the cursor can be on the ZWNJ, in the search node, or, when Lexical
                    // reads it from the browser, on the at-link node itself
                    const offset = selection.anchor.offset;
                    const searchIsEmpty = atLinkNode.getChildAtIndex(1)?.getTextContent() === '';
                    const atStart = searchIsEmpty ||
                        $isZWNJNode(anchorNode) ||
                        ($isAtLinkSearchNode(anchorNode) && offset === 0) ||
                        (anchorNode === atLinkNode && offset <= 1);
                    const atEnd = searchIsEmpty ||
                        ($isAtLinkSearchNode(anchorNode) && offset === anchorNode.getTextContentSize()) ||
                        (anchorNode === atLinkNode && offset === atLinkNode.getChildrenSize());

                    if (isBackward ? atStart : atEnd) {
                        $removeAtLink(atLinkNode, {focus: true});
                        return true;
                    }
                    return false;
                },
                COMMAND_PRIORITY_HIGH
            ),
            // prevent formatting commands when an at-link-search node is focused
            editor.registerCommand(
                FORMAT_TEXT_COMMAND,
                $skipFormatCommandIfNeeded,
                COMMAND_PRIORITY_HIGH
            ),
            editor.registerCommand(
                FORMAT_ELEMENT_COMMAND,
                $skipFormatCommandIfNeeded,
                COMMAND_PRIORITY_HIGH
            ),
            // prevent paste in the search node triggering external paste handlers
            editor.registerCommand(
                PASTE_COMMAND,
                (clipboardEvent) => {
                    const selection = $getSelection();

                    if (!selection || document.activeElement !== editor.getRootElement()) {
                        return false;
                    }

                    const atLinkNode = $isRangeSelection(selection) ? $getAtLinkNodeAt(selection.anchor.getNode()) : null;
                    if (atLinkNode) {
                        clipboardEvent.preventDefault();

                        const atLinkSearchNode = atLinkNode.getChildAtIndex(1);
                        const text = clipboardEvent.clipboardData.getData('text/plain');

                        if (text) {
                            atLinkSearchNode.setTextContent(atLinkSearchNode.getTextContent() + text);
                            atLinkSearchNode.selectEnd();
                        }

                        return true;
                    }
                    return false;
                },
                COMMAND_PRIORITY_HIGH
            )
        );
    });

    // register transforms to ensure at-link node trees are valid
    React.useEffect(() => {
        return editor.registerNodeTransform(AtLinkNode, (atLinkNode) => {
            // first child should always be a ZWNJ
            if (!$isZWNJNode(atLinkNode.getFirstChild())) {
                const zwnjNode = $createZWNJNode();
                $insertFirst(atLinkNode, zwnjNode);
            }

            // second child should be a search node
            if (!$isAtLinkSearchNode(atLinkNode.getChildAtIndex(1))) {
                const atLinkSearchNode = $createAtLinkSearchNode('');
                atLinkNode.append(atLinkSearchNode);
            }

            // we only want one search node, remove or replace any non-search nodes
            atLinkNode.getChildren().forEach((child, index) => {
                if (index > 0 && !$isAtLinkSearchNode(child)) {
                    const text = child.getTextContent?.();

                    if (!text) {
                        child.remove();
                    } else {
                        const atLinkSearchNode = $createAtLinkSearchNode(text);
                        child.replace(atLinkSearchNode);
                    }
                }
            });

            // consolidate multiple search nodes from previous step into single node
            const searchNode = atLinkNode.getChildAtIndex(1);
            const currentText = searchNode.getTextContent();
            let consolidatedText = currentText;
            atLinkNode.getChildren().forEach((child, index) => {
                if (index > 1) {
                    consolidatedText += child.getTextContent();
                    child.remove();
                }
            });
            if (consolidatedText !== currentText) {
                searchNode.setTextContent(consolidatedText);
            }
        });
    }, [editor]);

    // when a search result is selected, replace the at-link node with a link node
    const onItemSelect = React.useCallback((item) => {
        editor.update(() => {
            if (!item?.value) {
                $removeAtLink(focusedAtLinkNode, {focus: true});
                return;
            }

            const parent = focusedAtLinkNode.getParent();
            // we have to get the children nodes
            const children = parent.getChildren();

            let isTextLink = (children.length !== 1 || !$isAtLinkNode(children[0]));

            if (isTextLink) {
                const linkNode = $createLinkNode(item.value);
                const textNode = $createTextNode(item.label);
                linkNode.append(textNode);
                linkNode.setFormat(focusedAtLinkNode.getLinkFormat());

                focusedAtLinkNode.replace(linkNode);
                linkNode.selectEnd();

                setQuery('');
                setFocusedAtLinkNode(null);
            } else {
                const bookmarkNode = $createBookmarkNode({
                    url: item.value,
                    title: item.label
                });
                focusedAtLinkNode.replace(bookmarkNode);
                bookmarkNode.selectEnd();
            }

            if (item.type === 'internal' || item.type === 'default') {
                trackEvent('Link dropdown: Internal link chosen', {context: 'at-link', fromLatest: item.type === 'default', isBookmark: !isTextLink});
            } else {
                let linkTarget = isInternalUrl(item.value, siteUrl) ? 'internal' : 'external';
                trackEvent('Link dropdown: URL entered', {context: 'at-link', target: linkTarget, isBookmark: !isTextLink});
            }
        });
    }, [editor, focusedAtLinkNode, siteUrl]);

    // render nothing when we don't have a focused at-link node, or when picking
    // a result could not be allowed to change the document
    if (!focusedAtLinkNode || !isEditable) {
        return null;
    }

    // otherwise render search results popup
    return (
        <Portal data-testid="at-link-popup">
            <AtLinkResultsPopup
                atLinkNode={focusedAtLinkNode}
                isSearching={isSearching}
                listOptions={listOptions}
                query={query}
                onSelect={onItemSelect}
            />
        </Portal>
    );
};

// wrapping KoenigAtLinkPlugin means we can ensure all dependencies are available
// before rendering the plugin, avoiding complex conditionals in the plugin itself
export const AtLinkPlugin = () => {
    const {cardConfig} = React.useContext(KoenigComposerContext);
    const [editor] = useLexicalComposerContext();

    // do nothing if we haven't been passed a way to search internal links
    const enabled = typeof cardConfig?.searchLinks === 'function';
    if (!enabled) {
        return null;
    }

    // do nothing if the required nodes aren't loaded
    if (!editor.hasNodes([AtLinkNode, AtLinkSearchNode])) {
        return null;
    }

    return <KoenigAtLinkPlugin searchLinks={cardConfig.searchLinks} siteUrl={cardConfig.siteUrl} />;
};

export default AtLinkPlugin;
