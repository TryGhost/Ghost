import {DRAG_DISABLED_DATA_ATTR} from '../utils/draggable/draggable-constants';
import {useCallback, useEffect, useRef} from 'react';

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

// how far a press has to move before it starts moving the element, so that
// clicks and taps on the element's controls still work
const MOVE_THRESHOLD = 3;

const CONTROL_SELECTOR = 'input, textarea, select, [contenteditable="true"], [role="slider"]';

// The release at the end of a move would otherwise click whatever is under
// the pointer. A release that makes no click, such as the end of a touch
// drag, leaves nothing to cancel, so the listener only lives for this task.
function suppressNextClick() {
    const cancel = (event: MouseEvent) => {
        event.preventDefault();
        event.stopPropagation();
    };
    window.addEventListener('click', cancel, {capture: true, once: true});
    setTimeout(() => window.removeEventListener('click', cancel, {capture: true}), 0);
}

interface Press {
    pointerId: number;
    startX: number;
    startY: number;
    // pointer position relative to the element's position
    offsetX: number;
    offsetY: number;
    isMoving: boolean;
    endMove?: () => void;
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

    const currentX = useRef<number>();
    const currentY = useRef<number>();

    // Keep track of spacing, so we can allow negative spacing when resizing if the user placed the window outside the canvas
    // Contains an object with top, left, right and bottom spacing between the panel and the viewport
    const lastSpacing = useRef<Spacing>();

    // the latest adjusters, read by the listeners that are added once on mount
    const adjustOnDragRef = useRef(adjustOnDrag);
    adjustOnDragRef.current = adjustOnDrag;
    const adjustOnResizeRef = useRef(adjustOnResize);
    adjustOnResizeRef.current = adjustOnResize;

    const setPosition = useCallback(({x, y}: Point) => {
        const elem = ref.current;
        if (!elem) {
            return;
        }

        currentX.current = x;
        currentY.current = y;

        lastSpacing.current = {
            top: y,
            left: x,
            right: window.innerWidth - x - elem.offsetWidth,
            bottom: window.innerHeight - y - elem.offsetHeight
        };

        elem.style.transform = `translate(${x}px, ${y}px)`;
    }, []);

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

    useEffect(() => {
        const elem = ref.current;
        if (!elem) {
            return;
        }

        elem.classList.add('kg-card-movable');
        // the element moves itself, so pressing on it must not also pick up
        // the card it belongs to
        elem.dataset[DRAG_DISABLED_DATA_ATTR] = 'true';

        let press: Press | null = null;

        const startMove = (event: PointerEvent, activePress: Press) => {
            activePress.isMoving = true;
            // keep receiving the pointer's events wherever it goes
            elem.setPointerCapture(event.pointerId);

            const originalOverflow = elem.style.overflow;
            elem.style.overflow = 'hidden';

            activePress.endMove = () => {
                elem.style.overflow = originalOverflow;
            };
        };

        const onPointerMove = (event: PointerEvent) => {
            if (!press || event.pointerId !== press.pointerId) {
                return;
            }

            if (!press.isMoving) {
                const distance = Math.max(Math.abs(event.clientX - press.startX), Math.abs(event.clientY - press.startY));
                if (distance <= MOVE_THRESHOLD) {
                    return;
                }
                startMove(event, press);
            }

            let position: Point = {
                x: event.clientX - press.offsetX,
                y: event.clientY - press.offsetY
            };

            if (adjustOnDragRef.current) {
                position = adjustOnDragRef.current(elem, {...position, lastSpacing: lastSpacing.current});
            }

            setPosition(position);
        };

        const endPress = (event?: PointerEvent) => {
            if (!press || (event && event.pointerId !== press.pointerId)) {
                return;
            }

            if (press.isMoving) {
                press.endMove?.();
                if (event?.type === 'pointerup') {
                    suppressNextClick();
                }
            }

            press = null;
            window.removeEventListener('pointermove', onPointerMove);
            window.removeEventListener('pointerup', endPress);
            window.removeEventListener('pointercancel', endPress);
        };

        // form fields take presses for focus and text selection, and sliders,
        // such as the colour picker's, follow the pointer themselves
        const isOnControl = (event: Event) => {
            const control = event.target instanceof Element && event.target.closest(CONTROL_SELECTOR);
            return !!control && elem.contains(control);
        };

        // A press on the element's own surface keeps focus and the text
        // selection where they are, such as in the card being edited, and
        // can't start a text selection while the element moves
        const onMouseDown = (event: MouseEvent) => {
            if (!isOnControl(event)) {
                event.preventDefault();
            }
        };

        const onPointerDown = (event: PointerEvent) => {
            if (!event.isPrimary || event.button !== 0 || isOnControl(event)) {
                return;
            }

            endPress();
            press = {
                pointerId: event.pointerId,
                startX: event.clientX,
                startY: event.clientY,
                offsetX: event.clientX - (currentX.current || 0),
                offsetY: event.clientY - (currentY.current || 0),
                isMoving: false
            };

            // listen on window until the move starts and captures the pointer,
            // so that a fast first movement off the element isn't missed
            window.addEventListener('pointermove', onPointerMove);
            window.addEventListener('pointerup', endPress);
            window.addEventListener('pointercancel', endPress);
        };

        elem.addEventListener('pointerdown', onPointerDown);
        elem.addEventListener('mousedown', onMouseDown);

        const resizeObserver = new ResizeObserver(() => {
            const adjust = adjustOnResizeRef.current;
            if (!adjust || currentX.current === undefined || currentY.current === undefined) {
                return;
            }

            const position = adjust(elem, {x: currentX.current, y: currentY.current, lastSpacing: lastSpacing.current});

            if (position.x !== currentX.current || position.y !== currentY.current) {
                // Adjust the press offset to account for the difference in position moved
                // This is to make sure we don't jump drag position if the element is resized just after a press
                // Say you start dragging on a button that opens a collapsible section, if the section is resized -> this fixes glitches
                if (press) {
                    press.offsetX -= position.x - currentX.current;
                    press.offsetY -= position.y - currentY.current;
                }
                setPosition(position);
            }
        });
        resizeObserver.observe(elem);

        return () => {
            elem.removeEventListener('pointerdown', onPointerDown);
            elem.removeEventListener('mousedown', onMouseDown);
            endPress();
            resizeObserver.disconnect();
        };
    }, [setPosition]);

    return {ref, setPosition, getPosition};
}
