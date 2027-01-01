import {$isRangeSelection} from 'lexical';
import {createDOMRange, createRectsFromDOMRange} from '@lexical/selection';
import type {BaseSelection, LexicalEditor} from 'lexical';

export function $getSelectionRangeRect({selection, editor}: {selection: BaseSelection | null; editor: LexicalEditor}): DOMRect | null {
    if (!selection || !$isRangeSelection(selection)) {
        return null;
    }

    const anchor = selection.anchor;
    const focus = selection.focus;
    const selectionRange = createDOMRange(editor, anchor.getNode(), selection.anchor.offset, focus.getNode(), selection.focus.offset);

    if (!selectionRange) {
        return null;
    }

    const selectionRects = createRectsFromDOMRange(editor, selectionRange);
    const returnRect = selectionRects[0];

    if (!returnRect) {
        return null;
    }

    // we can get multiple rects if the selection spans multiple lines or has inline nodes like links
    if (selectionRects.length > 1) {
        // add up the widths of all rects using the first top position
        for (let i = 1; i < selectionRects.length; i++) {
            const rect = selectionRects[i];
            if (rect.top === returnRect.top) {
                returnRect.width += rect.width;
            }
        }
    }

    return returnRect;
}

// bottom edge of the selection's last line, for placing something below the selection
export function $getSelectionBottom({selection, editor}: {selection: BaseSelection | null; editor: LexicalEditor}): number | null {
    if (!selection || !$isRangeSelection(selection)) {
        return null;
    }

    const selectionRange = createDOMRange(editor, selection.anchor.getNode(), selection.anchor.offset, selection.focus.getNode(), selection.focus.offset);

    if (!selectionRange) {
        return null;
    }

    const selectionRects = createRectsFromDOMRange(editor, selectionRange);

    if (!selectionRects.length) {
        return null;
    }

    return Math.max(...selectionRects.map(rect => rect.bottom));
}
