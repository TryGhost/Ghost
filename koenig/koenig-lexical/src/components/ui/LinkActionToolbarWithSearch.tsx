import KoenigComposerContext from '../../context/KoenigComposerContext.jsx';
import Portal from './Portal.jsx';
import React from 'react';
import trackEvent from '../../utils/analytics.js';
import {$createRangeSelection, $getSelection, $setSelection} from 'lexical';
import {$getSelectionRangeRect} from '../../utils/$getSelectionRangeRect.js';
import {LinkInputWithSearch} from './LinkInputWithSearch.jsx';
import {TOGGLE_LINK_COMMAND} from '@lexical/link';
import {getScrollParent} from '../../utils/getScrollParent.js';
import {getVisibleBounds} from '../../utils/setFloatingElemPosition.js';
import {isInternalUrl} from '../../utils/isInternalUrl.js';
import {useLexicalComposerContext} from '@lexical/react/LexicalComposerContext';

export function LinkActionToolbarWithSearch({anchorElem, formatToolbarRef, href, onClose, ...props}) {
    const [editor] = useLexicalComposerContext();
    const {cardConfig} = React.useContext(KoenigComposerContext);

    const scrollContainer = React.useMemo(() => {
        return getScrollParent(editor.getRootElement());
    }, [editor]);

    const linkToolbarRef = React.useRef(null);

    // Position the link input and search results when they open.
    // Appears below the selected text unless at bottom of the document where it appears above toolbar.
    const updateLinkToolbarPosition = React.useCallback(() => {
        editor.update(() => {
            const toolbarElement = linkToolbarRef.current;
            if (!toolbarElement) {
                return;
            }

            const selection = $getSelection();
            if (!selection) {
                return;
            }

            const rangeRect = $getSelectionRangeRect({editor, selection});

            const editorElem = anchorElem.parentElement;

            if (!rangeRect || !editorElem || !toolbarElement) {
                return;
            }

            const editorRect = editorElem.getBoundingClientRect();

            let top = rangeRect.bottom + 10;

            // the format toolbar goes below the selection when there's no room above it;
            // sit below the format toolbar then, rather than on top of it
            let formatToolbarRect = null;
            const formatToolbarElement = formatToolbarRef?.current;
            if (formatToolbarElement) {
                const rect = formatToolbarElement.getBoundingClientRect();
                if (rect.top > rangeRect.top) {
                    formatToolbarRect = rect;
                    top = Math.max(top, rect.bottom + 10);
                }
            }

            const left = editorRect.left;
            const right = editorRect.right;

            toolbarElement.style.top = `${top}px`;
            toolbarElement.style.left = `${left}px`;
            toolbarElement.style.width = `${right - left}px`;

            // TODO: Max height is hardcoded to 30% of window height for results list + 54px (toolbar height),
            //  this is based on current styling and will need adjusting if styles change. We make this calculation
            //  to avoid the toolbar jumping between above/below positioning when the results list changes size.
            const toolbarMaxHeight = (window.innerHeight / 100 * 30) + 54;
            // a shortened results list (see below) starts each pass at its natural height
            const results = toolbarElement.querySelector('ul');
            if (results) {
                results.style.maxHeight = '';
            }
            const toolbarRect = toolbarElement.getBoundingClientRect();

            if (formatToolbarRect) {
                // there was no room above the selection for the format toolbar, so there is none
                // for this either: keep it on screen, below the format toolbar if it fits there,
                // above it if it fits there instead, and otherwise on the roomier side with the
                // results shortened to fit
                const visibleBounds = getVisibleBounds(anchorElem);
                const height = toolbarRect.height;
                const spaceBelow = visibleBounds.bottom - top;
                const aboveBottom = formatToolbarRect.top - 10;
                const spaceAbove = aboveBottom - visibleBounds.top;

                if (height > spaceBelow && height <= spaceAbove) {
                    top = aboveBottom - height;
                } else if (height > spaceBelow) {
                    const space = Math.max(spaceBelow, spaceAbove);
                    if (results) {
                        const otherHeight = height - results.getBoundingClientRect().height;
                        results.style.maxHeight = `${Math.max(0, space - otherHeight)}px`;
                    }
                    if (spaceAbove > spaceBelow) {
                        top = visibleBounds.top;
                    }
                }
                toolbarElement.style.top = `${top}px`;
            } else if (scrollContainer.scrollTop + toolbarRect.top + toolbarMaxHeight > scrollContainer.scrollHeight) {
                // near the end of the document the results would run past it, so go above the selection
                toolbarElement.style.top = `${rangeRect.top - toolbarRect.height - 55}px`;
            }
        });
    }, [anchorElem, editor, formatToolbarRef, scrollContainer]);

    React.useEffect(() => {
        updateLinkToolbarPosition();
    }, [updateLinkToolbarPosition]);

    // re-position on document scroll, window resize,
    // plus search results change to avoid gap appearing when positioned above the toolbar
    React.useEffect(() => {
        const scrollElement = getScrollParent(anchorElem);

        window.addEventListener('resize', updateLinkToolbarPosition);
        // the format toolbar follows the visual viewport, and this sits below it when flipped
        const visualViewport = window.visualViewport;
        visualViewport?.addEventListener('resize', updateLinkToolbarPosition);
        visualViewport?.addEventListener('scroll', updateLinkToolbarPosition);
        if (scrollElement) {
            scrollElement.addEventListener('scroll', updateLinkToolbarPosition);
        }

        const toolbarElement = linkToolbarRef.current;
        const toolbarMutationObserver = new MutationObserver(updateLinkToolbarPosition);
        toolbarMutationObserver.observe(toolbarElement, {childList: true, subtree: true});

        return () => {
            window.removeEventListener('resize', updateLinkToolbarPosition);
            visualViewport?.removeEventListener('resize', updateLinkToolbarPosition);
            visualViewport?.removeEventListener('scroll', updateLinkToolbarPosition);
            if (scrollElement) {
                scrollElement.removeEventListener('scroll', updateLinkToolbarPosition);
            }
            if (toolbarElement) {
                toolbarMutationObserver.disconnect();
            }
        };
    }, [anchorElem, updateLinkToolbarPosition]);

    const onLinkUpdate = (updatedHref, type) => {
        editor.update(() => {
            editor.dispatchCommand(TOGGLE_LINK_COMMAND, updatedHref || null);

            // remove selection to avoid format menu popup
            const selection = $getSelection();
            if (selection) {
                const focusNode = selection.focus.getNode();
                const rangeSelection = $createRangeSelection();
                rangeSelection.setTextNodeRange(focusNode, focusNode.getTextContentSize(), focusNode, focusNode.getTextContentSize());
                $setSelection(rangeSelection);
            }

            onClose();

            if (type === 'internal' || type === 'default') {
                trackEvent('Link dropdown: Internal link chosen', {context: 'text', fromLatest: type === 'default'});
            } else {
                try {
                    const target = isInternalUrl(updatedHref, cardConfig?.siteUrl) ? 'internal' : 'external';
                    trackEvent('Link dropdown: URL entered', {context: 'text', target});
                } catch (e) {
                    // noop
                }
            }
        });
    };

    return (
        <Portal>
            <div ref={linkToolbarRef} className="not-kg-prose fixed z-[10000]">
                <LinkInputWithSearch
                    cancel={onClose}
                    href={href}
                    update={onLinkUpdate}
                    {...props}
                />
            </div>
        </Portal>
    );
}
