import {getScrollParent} from './getScrollParent';

const VERTICAL_GAP = 10;

interface FloatingElemOptions {
    verticalGap?: number;
    controlOpacity?: boolean;
    // bottom of the target's last line, used when the element has to go below it
    targetBottom?: number | null;
}

// The part of the screen where the element can be seen: the visual viewport
// (on mobile the on-screen keyboard shrinks and may offset it, not the window),
// narrowed to the editor's scroll container minus its scroll-padding-top, which
// is where a sticky header overlapping the container declares itself.
export function getVisibleBounds(anchorElem: HTMLElement) {
    const viewport = window.visualViewport;
    let top = viewport ? viewport.offsetTop : 0;
    let bottom = top + (viewport ? viewport.height : window.innerHeight);

    const scrollElem = getScrollParent(anchorElem);
    if (scrollElem && scrollElem !== document.body && scrollElem !== document.documentElement) {
        const scrollRect = scrollElem.getBoundingClientRect();
        const scrollPaddingTop = parseFloat(window.getComputedStyle(scrollElem).scrollPaddingTop) || 0;
        top = Math.max(top, scrollRect.top + scrollPaddingTop);
        bottom = Math.min(bottom, scrollRect.bottom);
    }

    return {top, bottom};
}

export function setFloatingElemPosition(
    targetRect: DOMRect | null,
    floatingElem: HTMLElement,
    anchorElem: HTMLElement,
    options: FloatingElemOptions = {}
) {
    const resolvedOptions = Object.assign({
        verticalGap: VERTICAL_GAP,
        controlOpacity: false
    }, options);

    const scrollerElem = anchorElem.parentElement;

    if (!targetRect || !scrollerElem || !floatingElem) {
        return;
    }

    const floatingElemRect = floatingElem.getBoundingClientRect();
    const editorScrollerRect = scrollerElem.getBoundingClientRect();

    const visible = getVisibleBounds(anchorElem);

    let top = targetRect.top - floatingElemRect.height - resolvedOptions.verticalGap;

    // no room above the target (e.g. it starts at the top of the screen): place below it
    if (top < visible.top) {
        top = (resolvedOptions.targetBottom ?? targetRect.bottom) + resolvedOptions.verticalGap;
    }

    // never leave the visible area, even when the selection itself is scrolled out of view
    top = Math.min(top, visible.bottom - floatingElemRect.height);
    top = Math.max(top, visible.top);
    let left = targetRect.left + targetRect.width / 2 - floatingElemRect.width / 2;

    if (left < editorScrollerRect.left) {
        left = editorScrollerRect.left;
    }

    if (left + floatingElemRect.width > editorScrollerRect.right) {
        left = editorScrollerRect.right - floatingElemRect.width;
    }

    if (resolvedOptions.controlOpacity) {
        floatingElem.style.opacity = '1';
    }
    floatingElem.style.top = `${top}px`;
    floatingElem.style.left = `${left}px`;
}
