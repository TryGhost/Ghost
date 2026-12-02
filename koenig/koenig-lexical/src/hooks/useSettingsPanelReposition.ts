import debounce from 'lodash/debounce';
import useMovable from './useMovable';
import {getScrollParent} from '../utils/getScrollParent';
import {useCallback, useLayoutEffect, useRef} from 'react';
import type {Position, Spacing} from './useMovable';

const CARD_SPACING = 20; // default distance between card and settings panel
const MIN_RIGHT_SPACING = 20;
const MIN_TOP_SPACING = 66; // 66 is publish menu and word count size
const MIN_BOTTOM_SPACING = 20;
const MIN_LEFT_SPACING = 20;

interface KeepWithinSpacingOptions {
    x: number;
    y: number;
    topSpacing: number;
    bottomSpacing: number;
    rightSpacing: number;
    leftSpacing: number;
    lastSpacing?: Spacing;
}

interface UseSettingsPanelRepositionOptions {
    positionToRef?: Element;
}

function isMobile() {
    return window.innerWidth < 768 && window.innerHeight > window.innerWidth;
}

// panels are shown for cards that are being edited, and for cards that are
// only selected (e.g. the visibility panel on media cards), so both need to be
// found here and in getInitialPosition - otherwise the two disagree about the
// origin and the panel is positioned offscreen
const getPanelCardElement = () => {
    return document.querySelector('[data-kg-card-editing="true"]')
        || document.querySelector('[data-kg-card-selected="true"]');
};

// if the card element has a transform applied (e.g. wide cards) our panel elem becomes positioned
// relative to the card element rather than the window
const getCardOrigin = (cardElement: Element | null) => {
    const origin = {x: 0, y: 0};

    if (!cardElement) {
        return origin;
    }

    const cardStyles = window.getComputedStyle(cardElement);
    if (cardStyles.transform !== 'none') {
        const containerRect = cardElement.getBoundingClientRect();
        origin.x = containerRect.left;
        origin.y = containerRect.top;
    }

    return origin;
};

const getSelectedCardOrigin = () => getCardOrigin(getPanelCardElement());

function getWindowWidthAdjustment(panelElem: HTMLElement | null) {
    if (!panelElem) {
        return 0;
    }

    return parseInt(window.getComputedStyle(panelElem).getPropertyValue('--kg-breakout-adjustment') || '0', 10);
}

function getViewportDimensions(panelElem: HTMLElement | null) {
    const windowWidthAdjustment = getWindowWidthAdjustment(panelElem);

    return {
        width: window.innerWidth - windowWidthAdjustment,
        height: window.innerHeight
    };
}

function keepWithinSpacing(panelElem: HTMLElement | null, {x, y, topSpacing, bottomSpacing, rightSpacing, leftSpacing, lastSpacing}: KeepWithinSpacingOptions): Position {
    const origin = getSelectedCardOrigin();

    if (!panelElem) {
        return {x: x + origin.x, y: y + origin.y};
    }

    const windowWidthAdjustment = getWindowWidthAdjustment(panelElem);

    // Take previous position into account, and adjust the spacing to allow negative spacing if the previous position was offscreen
    if (lastSpacing && lastSpacing.top < topSpacing) {
        topSpacing = lastSpacing.top;
    }
    if (lastSpacing && lastSpacing.bottom < bottomSpacing) {
        bottomSpacing = lastSpacing.bottom;
    }
    if (lastSpacing && lastSpacing.right < rightSpacing) {
        rightSpacing = lastSpacing.right;
    }
    if (lastSpacing && lastSpacing.left < leftSpacing) {
        leftSpacing = lastSpacing.left;
    }

    const width = panelElem.offsetWidth;
    const height = panelElem.offsetHeight;

    const right = x + width + origin.x;
    const bottom = y + height + origin.y;

    const topIsOffscreen = (y + origin.y) < topSpacing;
    const bottomIsOffscreen = window.innerHeight - bottom < bottomSpacing;
    const rightIsOffscreen = window.innerWidth - right - windowWidthAdjustment < rightSpacing;
    const leftIsOffscreen = x < leftSpacing;
    let yAdjustment = 0;
    let xAdjustment = 0;

    if (topIsOffscreen && !bottomIsOffscreen) {
        yAdjustment = topSpacing - y - origin.y;
    }

    if (bottomIsOffscreen && !topIsOffscreen) {
        yAdjustment = -(bottomSpacing - (window.innerHeight - bottom));
    }

    if (rightIsOffscreen) {
        xAdjustment = -(rightSpacing - (window.innerWidth - right - windowWidthAdjustment));
    }

    if (leftIsOffscreen) {
        xAdjustment = leftSpacing - x - origin.x;
    }

    return {x: x + xAdjustment, y: y + yAdjustment};
}

function keepWithinSpacingOnDrag(panelElem: HTMLElement | null, {x, y}: Position): Position {
    const DISTANCE_FROM_BOUNDARY = 10;

    const topSpacing = DISTANCE_FROM_BOUNDARY;
    const bottomSpacing = DISTANCE_FROM_BOUNDARY;
    const rightSpacing = DISTANCE_FROM_BOUNDARY;
    const leftSpacing = DISTANCE_FROM_BOUNDARY;

    // Last spacing is ignored
    return keepWithinSpacing(panelElem, {x, y, topSpacing, bottomSpacing, rightSpacing, leftSpacing, lastSpacing: undefined});
}

function keepWithinSpacingOnResize(panelElem: HTMLElement | null, {x, y, lastSpacing}: Position): Position {
    return keepWithinSpacingOnDrag(panelElem, keepWithinSpacing(panelElem, {x, y, topSpacing: MIN_TOP_SPACING, bottomSpacing: MIN_BOTTOM_SPACING, rightSpacing: MIN_RIGHT_SPACING, leftSpacing: MIN_LEFT_SPACING, lastSpacing}));
}

export default function useSettingsPanelReposition({positionToRef}: UseSettingsPanelRepositionOptions = {}, cardWidth?: string) {
    const {ref, getPosition, setPosition} = useMovable({adjustOnResize: keepWithinSpacingOnResize, adjustOnDrag: keepWithinSpacingOnDrag});
    const previousViewport = useRef(getViewportDimensions(ref.current));
    const previousCardWidth = useRef(cardWidth);
    const previousCardOrigin = useRef({x: 0, y: 0});

    const getInitialPosition = useCallback((panelElem: HTMLElement): Position | undefined => {
        const panelHeight = panelElem.offsetHeight;
        const cardElement = positionToRef || getPanelCardElement();
        if (!cardElement) {
            return;
        }
        const containerRect = cardElement.getBoundingClientRect();
        // positions are relative to the card when it has a transform, see getCardOrigin
        const origin = getCardOrigin(cardElement);

        if (isMobile()) {
            // Mobile behaviour: position below card
            const x = window.innerWidth / 2 - panelElem.offsetWidth / 2 - origin.x;
            const y = containerRect.bottom + CARD_SPACING - origin.y;
            return keepWithinSpacingOnDrag(panelElem, {x, y});
        }

        // We correct the height of the container to the height of the container that is on screen, then the positioning is better
        const visibleHeight = Math.min(window.innerHeight, containerRect.bottom) - containerRect.top;

        // position vertically centered
        // if we already have top set, leave it so that toggling additional settings doesn't cause the panel to jump (unless it would be offscreen)
        const containerMiddle = containerRect.top + (visibleHeight / 2);

        let y = containerMiddle - (panelHeight) / 2 - origin.y;

        // position to right of panel
        let x = containerRect.right + CARD_SPACING - origin.x;

        return keepWithinSpacingOnResize(panelElem, {x, y});
    }, [positionToRef]);

    const onResize = useCallback((panelElem: HTMLElement) => {
        const position = getPosition();
        if (!position) {
            return;
        }

        let {x, y} = position;
        const {lastSpacing} = position;

        const viewport = getViewportDimensions(panelElem);

        // If the viewport size has increased, move the panel towards the initial position instead of keeping it in the same place
        // This increases the UX when the viewport is too small and the user resizes or rotates the screen -> it will move towards the preferred position so that it is fully visible
        if (viewport.height > previousViewport.current.height) {
            const heightIncrease = viewport.height - previousViewport.current.height;
            const initialPosition = getInitialPosition(panelElem);
            if (initialPosition) {
                if (initialPosition.y > y) {
                    y += Math.min(initialPosition.y - y, heightIncrease);
                }
            }
        }

        if (viewport.width > previousViewport.current.width) {
            const widthIncrease = viewport.width - previousViewport.current.width;
            const initialPosition = getInitialPosition(panelElem);
            if (initialPosition) {
                if (initialPosition.x > x) {
                    x += Math.min(initialPosition.x - x, widthIncrease);
                }
            }
        }

        setPosition(keepWithinSpacingOnResize(panelElem, {x, y, lastSpacing}));

        previousViewport.current = viewport;
    }, [getInitialPosition, setPosition, getPosition]);

    // reposition on scroll container resize, covers two cases:
    // 1. window is resized
    // 2. sidebar is opened/closed
    useLayoutEffect(() => {
        if (!ref.current) {
            return;
        }

        const container = getScrollParent(ref.current) || document.body;
        let prevWidth = 0;

        const panelRepositionDebounced = debounce((newWidth: number) => {
            prevWidth = newWidth;
            if (!ref.current) {
                return;
            }
            onResize(ref.current);
        }, 100, {leading: true, trailing: true});

        const resizeObserver = new ResizeObserver((entries) => {
            for (const entry of entries) {
                if (entry.contentBoxSize?.[0]) {
                    const width = entry.contentBoxSize[0].inlineSize;
                    if (typeof width === 'number' && width !== prevWidth) {
                        panelRepositionDebounced(width);
                    }
                }
            }
        });

        resizeObserver.observe(container);

        return () => {
            resizeObserver.disconnect();
        };
    }, [onResize, ref]);

    // position on first render
    useLayoutEffect(() => {
        if (!ref || !ref.current) {
            return;
        }
        try {
            const initialPosition = getInitialPosition(ref.current);
            if (initialPosition) {
                setPosition(initialPosition);
            }
        } catch (e) {
            console.error(e);
        }
    }, [getInitialPosition, setPosition, ref]);

    // account for wide cards using a transform so we need to adjust the origin position
    //  NOTE: we want to make sure this doesn't happen on the first render so previousCardWidth must start as undefined
    useLayoutEffect(() => {
        const position = getPosition();

        if (cardWidth === 'wide' && previousCardWidth.current !== 'wide') {
            // offset origin to account for wide card (origin = card origin)
            const cardElement = document.querySelector('[data-kg-card-editing="true"]');
            if (!cardElement) {
                return;
            }
            const containerRect = cardElement.getBoundingClientRect();
            const origin = {x: containerRect.left + 2, y: containerRect.top + 1}; // not sure why 2,1 offsets mild bounce in positioning
            previousCardOrigin.current = origin;

            if (position) {
                const x = position.x - origin.x;
                const y = position.y - origin.y;
                setPosition(keepWithinSpacingOnResize(ref.current, {x, y}));
            }
        } else if (previousCardWidth.current === 'wide' && cardWidth !== 'wide') {
            // reset origin to window origin
            if (position) {
                const x = position.x + previousCardOrigin.current.x;
                const y = position.y + previousCardOrigin.current.y;
                setPosition(keepWithinSpacingOnResize(ref.current, {x, y}));
            }
        }
        previousCardWidth.current = cardWidth;
    }, [cardWidth, getPosition, getInitialPosition, setPosition, ref]);

    return {ref};
}
