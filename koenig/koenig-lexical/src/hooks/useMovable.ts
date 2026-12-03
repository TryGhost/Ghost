import {useCallback, useEffect, useRef} from 'react';

// TODO: this is a temporary unique-id generator, need better solution
function guidFor() {
    // create unique id
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
        const r = Math.random() * 16 | 0;
        const v = c === 'x' ? r : ((r & 0x3) | 0x8);
        return v.toString(16);
    });
}

export interface Spacing {
    top: number;
    left: number;
    right: number;
    bottom: number;
}

export interface Point {
    x: number;
    y: number;
}

// What an adjuster is given: the proposed point plus the spacing recorded by the last setPosition
export interface Position extends Point {
    lastSpacing?: Spacing;
}

type AdjustPosition = (elem: HTMLElement, position: Position) => Point;

export interface UseMovableOptions {
    adjustOnResize?: AdjustPosition;
    adjustOnDrag?: AdjustPosition;
}

type MoveEvent = MouseEvent | TouchEvent;

function getClientPoint(e: MoveEvent) {
    const {clientX, clientY} = 'touches' in e ? e.touches[0] : e;
    return {clientX, clientY};
}

/**
 * useMovable
 * @param {Object} options
 * @param {Function} options.adjustOnResize - function called when panel size was changed
 * @returns {Object} ref - a ref that should be attached to the element that should be movable
 *
 * @description
 * useMovable is a hook that allows an element to be moved around the screen by dragging it.
 *
 * @example
 * const {ref} = useMovable();
 */
export default function useMovable({adjustOnResize, adjustOnDrag}: UseMovableOptions = {}) {
    const ref = useRef<HTMLDivElement>(null);

    const moveThreshold = 3;

    // Use refs to avoid re-renders, see https://reactjs.org/docs/hooks-faq.html#is-there-something-like-instance-variables
    const active = useRef(false);
    const currentX = useRef<number>();
    const currentY = useRef<number>();

    /**
     * Cursor offset from the left top side of the panel on touchstart/mousedown
     */
    const offsetX = useRef(0);
    const offsetY = useRef(0);

    // Keep track of spacing, so we can allow negative spacing when resizing if the user placed the window outside the canvas
    // Contains an object with top, left, right and bottom spacing between the panel and the viewport
    const lastSpacing = useRef<Spacing>();

    const originalOverflow = useRef<string>();
    const guid = guidFor();

    // React event handlers get added to the root element, so if we add listeners to the ref directly
    // and call stopPropagation they stop any React events on child nodes from firing.
    // Instead we add the listeners to the body and check if the event target is the ref.
    const addRefEventListener = (event: 'touchstart' | 'mousedown', handler: (e: MoveEvent) => void) => {
        const listener = (e: MoveEvent) => {
            if (e.target instanceof Node && ref.current?.contains(e.target)) {
                handler(e);
            }
        };

        document.body.addEventListener(event, listener, false);

        return listener;
    };

    const cancelClick = useCallback((e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
    }, []);

    const setPosition = useCallback(({x, y}: Point) => {
        const elem = ref.current;
        if (!elem) {
            return;
        }

        currentX.current = x;
        currentY.current = y;

        // Update spacing
        const spacing: Spacing = {
            top: y,
            left: x,
            right: window.innerWidth - x - elem.offsetWidth,
            bottom: window.innerHeight - y - elem.offsetHeight
        };
        lastSpacing.current = spacing;

        elem.style.transform = `translate(${x}px, ${y}px)`;
    }, [ref]);

    // undefined until the first setPosition call
    const getPosition = useCallback((): Position | undefined => {
        if (currentX.current === undefined || currentY.current === undefined) {
            return undefined;
        }

        return {
            x: currentX.current,
            y: currentY.current,
            lastSpacing: lastSpacing.current
        };
    }, []);

    const disableScroll = useCallback(() => {
        const elem = ref.current;
        if (!elem) {
            return;
        }

        originalOverflow.current = elem.style.overflow;
        elem.style.overflow = 'hidden';
    }, [ref]);

    const enableScroll = useCallback(() => {
        // undefined when the drag never passed the move threshold, so there is nothing to restore
        if (ref.current && originalOverflow.current !== undefined) {
            ref.current.style.overflow = originalOverflow.current;
        }
    }, [ref]);

    const disableSelection = useCallback(() => {
        window.getSelection()?.removeAllRanges();

        const stylesheet = document.createElement('style');
        stylesheet.id = `stylesheet-${guid}`;

        document.head.appendChild(stylesheet);

        stylesheet.sheet?.insertRule('* { user-select: none !important; }', 0);
    }, [guid]);

    const enableSelection = useCallback(() => {
        const stylesheet = document.getElementById(`stylesheet-${guid}`);
        stylesheet?.remove();
    }, [guid]);

    // disabling pointer events prevents inputs being activated when drag finishes,
    // preventing clicks stops any event handlers that may otherwise result in the
    // movable element being closed when the drag finishes
    const disablePointerEvents = useCallback(() => {
        if (ref.current) {
            ref.current.style.pointerEvents = 'none';
        }
        window.addEventListener('click', cancelClick, {capture: true, passive: false});
    }, [ref, cancelClick]);

    const enablePointerEvents = useCallback(() => {
        if (ref.current) {
            ref.current.style.pointerEvents = '';
        }
        window.removeEventListener('click', cancelClick, {capture: true});
    }, [ref, cancelClick]);

    const drag = useCallback((e: MoveEvent) => {
        const {clientX: eventX, clientY: eventY} = getClientPoint(e);

        if (!active.current) {
            if (
                Math.abs(eventX - offsetX.current - (currentX.current || 0)) > moveThreshold ||
                Math.abs(eventY - offsetY.current - (currentY.current || 0)) > moveThreshold
            ) {
                disableScroll();
                disableSelection();
                disablePointerEvents();
                active.current = true;
            }
        }

        if (active.current) {
            const elem = ref.current;
            if (!elem) {
                return;
            }

            let position: Point = {
                x: eventX - offsetX.current,
                y: eventY - offsetY.current
            };

            if (adjustOnDrag) {
                position = adjustOnDrag(elem, {...position, lastSpacing: lastSpacing.current});
            }

            setPosition(position);
        }
    }, [moveThreshold, setPosition, disableScroll, disableSelection, disablePointerEvents, adjustOnDrag]);

    const dragEnd = useCallback(() => {
        active.current = false;

        window.removeEventListener('touchend', dragEnd, {capture: true});
        window.removeEventListener('touchmove', drag, {capture: true});
        window.removeEventListener('mouseup', dragEnd, {capture: true});
        window.removeEventListener('mousemove', drag, {capture: true});

        enableScroll();
        enableSelection();

        // timeout required so immediate events blocked until the dragEnd has fully realised
        setTimeout(() => {
            enablePointerEvents();
        }, 5);
    }, [enableScroll, enableSelection, enablePointerEvents, drag]);

    const addActiveEventListeners = useCallback(() => {
        window.addEventListener('touchend', dragEnd, {capture: true, passive: true});
        window.addEventListener('touchmove', drag, {capture: true, passive: true});
        window.addEventListener('mouseup', dragEnd, {capture: true, passive: true});
        window.addEventListener('mousemove', drag, {capture: true, passive: true});
    }, [dragEnd, drag]);

    const dragStart = useCallback((e: MoveEvent) => {
        e.stopPropagation();
        active.current = false;

        if ('touches' in e || e.button === 0) {
            const {clientX, clientY} = getClientPoint(e);
            offsetX.current = clientX - (currentX.current || 0);
            offsetY.current = clientY - (currentY.current || 0);

            for (const element of e.composedPath()) {
                if (element instanceof Element && element.matches('input')) {
                    break;
                }

                if (element === ref.current) {
                    addActiveEventListeners();
                    break;
                }
            }
        }
    }, [ref, addActiveEventListeners]);

    const addStartEventListeners = useCallback(() => {
        const touchStartListener = addRefEventListener('touchstart', dragStart);
        const mouseDownListener = addRefEventListener('mousedown', dragStart);

        return () => {
            ref.current?.removeEventListener('touchstart', touchStartListener);
            ref.current?.removeEventListener('mousedown', mouseDownListener);
        };
    }, [dragStart]);

    const removeActiveEventListeners = useCallback(() => {
        window.removeEventListener('touchend', dragEnd, {capture: true});
        window.removeEventListener('touchmove', drag, {capture: true});
        window.removeEventListener('mouseup', dragEnd, {capture: true});
        window.removeEventListener('mousemove', drag, {capture: true});
    }, [dragEnd, drag]);

    useEffect(() => {
        const elem = ref.current;
        if (!elem) {
            return;
        }

        elem.setAttribute('draggable', 'true');
        elem.classList.add('kg-card-movable');
        let _resizeObserver: ResizeObserver | undefined;
        const removeStartEventListeners = addStartEventListeners();

        if (adjustOnResize) {
            _resizeObserver = new ResizeObserver(() => {
                if (currentX.current === undefined || currentY.current === undefined) {
                    return;
                }

                const position = adjustOnResize(elem, {x: currentX.current, y: currentY.current, lastSpacing: lastSpacing.current});

                if (position.x !== currentX.current || position.y !== currentY.current) {
                    // Adjust offsetX and offsetY to account for the difference in position moved
                    // This is to make sure we don't jump drag position if the element is resized just after touch start
                    // Say you start dragging on a button that opens a collapsible section, if the section is resized -> this fixes glitches
                    offsetX.current = offsetX.current - (position.x - currentX.current);
                    offsetY.current = offsetY.current - (position.y - currentY.current);
                    setPosition(position);
                }
            });
            _resizeObserver.observe(elem);
        }

        // Cleanup event listeners on unmount
        return () => {
            removeStartEventListeners();
            removeActiveEventListeners();
            _resizeObserver?.disconnect();
            enableSelection();
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    return {ref, setPosition, getPosition};
}
