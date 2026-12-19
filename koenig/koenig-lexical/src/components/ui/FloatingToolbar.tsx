import Portal from '../../components/ui/Portal';
import React from 'react';
import {$getSelection} from 'lexical';
import {$getSelectionBottom, $getSelectionRangeRect} from '../../utils/$getSelectionRangeRect';
import {getScrollParent} from '../../utils/getScrollParent';
import {setFloatingElemPosition} from '../../utils/setFloatingElemPosition';

export default function FloatingToolbar({
    anchorElem,
    children,
    editor,
    isVisible,
    toolbarRef,
    targetElem,
    onReposition,
    shouldReposition = true,
    controlOpacity
}) {
    const updateToolbarPosition = React.useCallback((reposition = true) => {
        editor.update(() => {
            const toolbarElement = toolbarRef?.current;
            if (!toolbarElement) {
                return;
            }

            // don't reposition toolbar if visible and reposition disabled
            if (toolbarElement.style.opacity === '1' && !reposition) {
                return;
            }

            let rangeRect;
            let targetBottom = null;

            if (targetElem) {
                const rects = targetElem.getClientRects();
                rangeRect = rects[0];
                targetBottom = rects.length ? rects[rects.length - 1].bottom : null;
            }

            if (!rangeRect) {
                const selection = $getSelection();
                rangeRect = $getSelectionRangeRect({editor, selection});
                targetBottom = $getSelectionBottom({editor, selection});
            }

            if (!rangeRect) {
                return;
            }

            setFloatingElemPosition(rangeRect, toolbarElement, anchorElem, {controlOpacity, targetBottom});
        });
    }, [anchorElem, controlOpacity, editor, targetElem, toolbarRef]);

    React.useEffect(() => {
        if (isVisible) {
            updateToolbarPosition(shouldReposition);

            if (shouldReposition) {
                onReposition?.();
            }
        }
    }, [isVisible, onReposition, shouldReposition, updateToolbarPosition]);

    React.useEffect(() => {
        const scrollElement = getScrollParent(anchorElem);

        // the on-screen keyboard opening or closing, and iOS scrolling the page to keep
        // the caret visible, change only the visual viewport, so window resize misses them
        const visualViewport = window.visualViewport;

        window.addEventListener('resize', updateToolbarPosition);
        visualViewport?.addEventListener('resize', updateToolbarPosition);
        visualViewport?.addEventListener('scroll', updateToolbarPosition);
        if (scrollElement) {
            scrollElement.addEventListener('scroll', updateToolbarPosition);
        }

        return () => {
            window.removeEventListener('resize', updateToolbarPosition);
            visualViewport?.removeEventListener('resize', updateToolbarPosition);
            visualViewport?.removeEventListener('scroll', updateToolbarPosition);
            if (scrollElement) {
                scrollElement.removeEventListener('scroll', updateToolbarPosition);
            }
        };
    }, [anchorElem, updateToolbarPosition]);

    if (!isVisible) {
        return null;
    }

    return (
        <Portal>
            <div ref={toolbarRef} className="not-kg-prose fixed z-[10000]" style={{opacity: 0, transition: 'opacity 100ms ease'}} data-kg-floating-toolbar>
                {children}
            </div>
        </Portal>
    );
}
