import * as constants from './draggable-constants';
import * as utils from './draggable-utils';
import EventEmitter from 'eventemitter3';
import {DragDropContainer} from './DragDropContainer';
import {ScrollHandler} from './ScrollHandler';
import type {DragDropContainerOptions, DroppablePosition, GhostElement, IndicatorPosition} from './DragDropContainer';
import type {DraggableInfo} from './ScrollHandler';

interface GhostInfo {
    element: GhostElement;
    // where the ghost renders before it is moved
    positionX: number;
    positionY: number;
    // the point in the ghost that follows the pointer
    anchorX: number;
    anchorY: number;
}

interface ListenerOptions {
    capture?: boolean;
    passive?: boolean;
}

interface DragDropEventMap {
    pointerdown: PointerEvent;
    pointermove: PointerEvent;
    pointerup: PointerEvent;
    pointercancel: PointerEvent;
    keydown: KeyboardEvent;
    contextmenu: MouseEvent;
    dragstart: DragEvent;
}

interface Point {
    x: number;
    y: number;
}

// how far a press has to move before it becomes a drag, so a click or tap
// still selects the card
const MOVE_THRESHOLD = 1;

interface EventHandlerEntry {
    handler: (event: Event) => void;
    options?: ListenerOptions;
}

export interface DragDropContainerHandle {
    enableDrag(): void;
    disableDrag(): void;
    refresh(): void;
    destroy(): void;
}

export class DragDropHandler {
    EE: EventEmitter;
    editorContainerElement: HTMLElement;
    containers: DragDropContainer[] = [];
    draggableInfo: DraggableInfo | null = null;
    ghostInfo: GhostInfo | null = null;
    grabbedElement: HTMLElement | null = null;
    scrollHandler: ScrollHandler;
    sourceContainer: DragDropContainer | null = null;
    isDragging = false;

    _currentOverContainer: DragDropContainer | null = null;
    _currentOverContainerElem: Element | null = null;
    _currentOverDroppableElem: Element | null = null;
    _currentOverDroppablePosition: DroppablePosition | null = null;
    _dropIndicator: HTMLElement | null = null;
    _dropIndicatorTimeout?: ReturnType<typeof setTimeout>;
    _elementsWithHoverRemoved: Map<Element, string[]> | null = null;
    _eventHandlers: Partial<Record<keyof DragDropEventMap, EventHandlerEntry>> = {};
    _ghostContainerElement: HTMLElement | null = null;
    _rafUpdateGhostElementPosition: (time: number) => void;
    _transformedDroppables: HTMLElement[] = [];
    _pointerId: number | null = null;
    _waitForDragStartPromise: Promise<void> | null = null;

    // lifecycle ---------------------------------------------------------------

    constructor({editorContainerElement}: {editorContainerElement: HTMLElement}) {
        this.editorContainerElement = editorContainerElement;
        this.containers = [];
        this.scrollHandler = new ScrollHandler();
        this._eventHandlers = {};
        this._transformedDroppables = [];

        // bind any raf handler functions
        this._rafUpdateGhostElementPosition = this._updateGhostElementPosition.bind(this);
        this._preventDefault = this._preventDefault.bind(this);

        // set up document event listeners
        this._addGrabListeners();

        // append body elements
        this._appendGhostContainerElement();

        this.EE = new EventEmitter();
    }

    destroy(): void {
        // reset any on-going drag and remove any temporary listeners
        this.cleanup();

        // clean up document event listeners
        this._removeGrabListeners();

        // remove body elements
        this._removeDropIndicator();
        this._removeGhostContainerElement();
    }

    // interface ---------------------------------------------------------------

    registerContainer(element: HTMLElement, options: DragDropContainerOptions): DragDropContainerHandle {
        const container = new DragDropContainer(element, options);
        this.containers.push(container);

        // return a minimal interface to the container because this class
        // should be used for management rather than the container class instance
        return {
            enableDrag: () => {
                container.enableDrag();
            },

            disableDrag: () => {
                container.disableDrag();
            },

            refresh: () => {
                // re-calculate draggables/droppables
                container.refresh();
            },

            destroy: () => {
                // unregister container
                container.disableDrag();
                this.containers = this.containers.filter(c => c !== container);
            }
        };
    }

    // abandon a drag in progress without dropping it
    cancelDrag() {
        this._resetDrag();
    }

    // remove all containers and event handlers, useful when leaving an editor route
    cleanup(): void {
        this.containers.forEach(container => container.disableDrag());
        this.containers = [];
        // cancel any tasks and remove intermittent event handlers
        this._resetDrag();
    }

    // event handlers ----------------------------------------------------------

    // Koenig tracks drags with pointer events rather than native drag and
    // drop so that one drag can cross containers and works the same way for
    // mouse, touch and pen
    _onPointerDown(event: PointerEvent): void {
        if (this.isDragging || !event.isPrimary || event.button !== 0) {
            return;
        }

        const target = event.target instanceof Element ? event.target : null;
        const grabbed = utils.getParent(target, constants.DRAGGABLE_SELECTOR);
        const grabbedElement = grabbed instanceof HTMLElement ? grabbed : null;
        this.grabbedElement = grabbedElement;

        if (!grabbedElement) {
            return;
        }

        // a touch or pen anywhere but the handle is left to scroll the page
        if (event.pointerType !== 'mouse' && !utils.getParent(target, constants.DRAG_HANDLE_SELECTOR)) {
            return;
        }

        // some elements may have explicitly disabled dragging such as
        // captions where we want to allow text selection instead
        const dragDisabledElement = utils.getParent(target, constants.DRAG_DISABLED_SELECTOR);
        if (dragDisabledElement && grabbedElement.contains(dragDisabledElement)) {
            return;
        }

        const containerElement = utils.getParent(grabbedElement, constants.CONTAINER_SELECTOR);
        const container = this.containers.find(c => c.element === containerElement);
        this.sourceContainer = container || null;

        if (container?.isDragEnabled) {
            this._waitForDragStart(event).then((startPosition) => {
                // stop the drag creating a selection
                window.getSelection()?.removeAllRanges();
                // set up the drag details
                this._initiateDrag(event, startPosition, container, grabbedElement);
            }).catch((reason) => {
                if (!(reason as {isCanceled?: boolean}).isCanceled) {
                    throw reason;
                }
            });
        }
    }

    _onPointerMove(event: PointerEvent): void {
        if (event.pointerId !== this._pointerId) {
            return;
        }

        event.preventDefault();

        if (this.draggableInfo) {
            this.draggableInfo.pointerPosition.x = event.clientX;
            this.draggableInfo.pointerPosition.y = event.clientY;

            this._handleDrag(this.draggableInfo);
        }
    }

    _onPointerUp(event: PointerEvent): void {
        if (event.pointerId !== this._pointerId) {
            return;
        }

        const draggableInfo = this.draggableInfo;

        if (draggableInfo) {
            let success = false;

            // TODO: accept object rather than positioned args? OR, should the
            // droppable data be stored on draggableInfo?
            if (this._currentOverContainer) {
                success = this._currentOverContainer.onDrop(
                    draggableInfo,
                    this._currentOverDroppableElem,
                    this._currentOverDroppablePosition
                );
            }

            this.containers.forEach((container) => {
                container.onDropEnd(draggableInfo, success);
            });
        }

        // remove drag info and any ghost element
        this._resetDrag();
    }

    // the browser has taken the pointer for something else, such as a system
    // gesture, so abandon the drag without dropping
    _onPointerCancel(event: PointerEvent): void {
        if (event.pointerId === this._pointerId) {
            this._resetDrag();
        }
    }

    // a press held on the handle would otherwise open the context menu or
    // start a native drag in the middle of ours
    _preventDefault(event: Event): void {
        event.preventDefault();
    }

    // cancel drag on escape
    _onKeyDown(event: KeyboardEvent): void {
        if (this.isDragging && event.key === 'Escape') {
            this._resetDrag();
        }
    }

    // private -----------------------------------------------------------------

    // Resolves with the pointer position once a press on a draggable moves far
    // enough to become a drag, or rejects with {isCanceled: true} if the press
    // ends first
    async _waitForDragStart(startEvent: PointerEvent): Promise<Point> {
        // if we somehow already have a waiting promise, cancel it and keep the new one
        if (this._waitForDragStartPromise) {
            this.EE.emit('drag-start-canceled');
            this._waitForDragStartPromise = null;
        }

        const position: Point = {x: startEvent.clientX, y: startEvent.clientY};

        const onMove = (event: PointerEvent) => {
            if (event.pointerId !== startEvent.pointerId) {
                return;
            }

            position.x = event.clientX;
            position.y = event.clientY;

            if (
                Math.abs(startEvent.clientX - event.clientX) > MOVE_THRESHOLD ||
                Math.abs(startEvent.clientY - event.clientY) > MOVE_THRESHOLD
            ) {
                this.EE.emit('drag-start-conditions-met');
            }
        };

        const onEnd = (event: PointerEvent) => {
            if (event.pointerId === startEvent.pointerId) {
                this.EE.emit('drag-start-canceled');
            }
        };

        // a mouse press on an element with native drag and drop lets the
        // native drag win
        const onNativeDrag = () => {
            this.EE.emit('drag-start-canceled');
        };

        const isMouse = startEvent.pointerType === 'mouse';

        const waitForDragStart = (): Promise<void> => {
            document.addEventListener('pointermove', onMove);
            document.addEventListener('pointerup', onEnd);
            document.addEventListener('pointercancel', onEnd);

            if (isMouse) {
                document.addEventListener('drag', onNativeDrag);
            } else {
                document.addEventListener('contextmenu', this._preventDefault);
                document.addEventListener('dragstart', this._preventDefault);
            }

            return new Promise((resolve, reject) => {
                const conditionsMet = () => {
                    this.EE.removeListener('drag-start-canceled', canceled);
                    resolve();
                };

                const canceled = () => {
                    this.EE.removeListener('drag-start-conditions-met', conditionsMet);
                    reject({isCanceled: true});
                };

                this.EE.once('drag-start-conditions-met', conditionsMet);
                this.EE.once('drag-start-canceled', canceled);
            });
        };

        this._waitForDragStartPromise = waitForDragStart()
            .finally(() => {
                this._waitForDragStartPromise = null;

                document.removeEventListener('pointermove', onMove);
                document.removeEventListener('pointerup', onEnd);
                document.removeEventListener('pointercancel', onEnd);
                document.removeEventListener('drag', onNativeDrag);
                document.removeEventListener('contextmenu', this._preventDefault);
                document.removeEventListener('dragstart', this._preventDefault);
            });

        await this._waitForDragStartPromise;

        return position;
    }

    // called once drag start conditions have been met
    _initiateDrag(startEvent: PointerEvent, startPosition: Point, sourceContainer: DragDropContainer, grabbedElement: HTMLElement): void {
        this.isDragging = true;
        this._pointerId = startEvent.pointerId;
        utils.applyUserSelect(document.body, 'none');

        const draggableInfoSeed = sourceContainer.getDraggableInfo(grabbedElement);

        if (!draggableInfoSeed) {
            this._resetDrag();
            return;
        }

        // append the drop indicator if it doesn't already exist - we append to
        // the editor's element rather than body so it needs to be re-appended
        // each time a drag is initiated in a new editor instance
        this._appendDropIndicator();

        // merge the live element/pointer position onto the seed to form the full DraggableInfo
        const draggableInfo: DraggableInfo = {
            ...draggableInfoSeed,
            element: grabbedElement,
            pointerPosition: {...startPosition}
        };
        this.draggableInfo = draggableInfo;

        this.containers.forEach((container) => {
            container.onDragStart(draggableInfo);
        });

        // style the dragged element
        this.draggableInfo.element.style.opacity = '0.5';

        // create the ghost element and cache its position to avoid costly
        // getBoundingClientRect calls in the mousemove handler
        const ghostElement = sourceContainer.createGhostElement(this.draggableInfo);
        if (ghostElement && ghostElement instanceof HTMLElement) {
            this._ghostContainerElement!.appendChild(ghostElement);
            const ghostElementRect = ghostElement.getBoundingClientRect();
            // a mouse pointer drags the ghost by its top-left corner, so the
            // ghost sits beside the cursor. A finger would hide that corner and
            // most of the ghost, so a touch drags it by its centre instead
            const isMouse = startEvent.pointerType === 'mouse';
            const ghostInfo: GhostInfo = {
                element: ghostElement,
                positionX: ghostElementRect.x,
                positionY: ghostElementRect.y,
                anchorX: isMouse ? 0 : ghostElementRect.width / 2,
                anchorY: isMouse ? 0 : ghostElementRect.height / 2
            };
            this.ghostInfo = ghostInfo;
        } else {

            console.warn('container.createGhostElement did not return an element', this.draggableInfo, { ghostElement });
            this._resetDrag();
            return;
        }

        // add watches to follow the drag/drop
        this._addMoveListeners();
        this._addReleaseListeners();
        this._addKeyDownListeners();

        // start ghost element following the mouse
        requestAnimationFrame(this._rafUpdateGhostElementPosition);

        // let the scroll handler select the scrollable element
        this.scrollHandler.dragStart(this.draggableInfo);

        // prevent the pointer showing the text caret over text content whilst dragging
        document.querySelectorAll<HTMLElement>('[data-kg="editor"] [data-lexical-editor]').forEach((el) => {
            el.style.setProperty('cursor', 'default', 'important');
        });

        // prevent hover effects showing whilst dragging
        this._removeHoverClasses();

        this._handleDrag(draggableInfo);
    }

    _removeHoverClasses(): void {
        this._restoreHoverClasses();

        this._elementsWithHoverRemoved = new Map();

        const elementsWithHover = document.querySelectorAll('[class*="hover:"]');

        elementsWithHover.forEach((element) => {
            const hoverClasses = Array.from(element.classList.values()).filter(cls => cls.startsWith('hover:'));

            this._elementsWithHoverRemoved!.set(element, hoverClasses);

            element.classList.remove(...hoverClasses);
        });
    }

    _restoreHoverClasses(): void {
        if (!this._elementsWithHoverRemoved) {
            return;
        }

        this._elementsWithHoverRemoved.forEach((hoverClasses, element) => {
            element.classList.add(...hoverClasses);
        });

        this._elementsWithHoverRemoved = new Map();
    }

    // called when mouse moves whilst a drag is in progress
    _handleDrag(draggableInfo: DraggableInfo): void {
        // hide the ghost element so that it's not picked up by elementFromPoint
        // when determining the target element under the mouse
        this._ghostContainerElement!.hidden = true;
        const target = document.elementFromPoint(
            draggableInfo.pointerPosition.x,
            draggableInfo.pointerPosition.y
        );
        draggableInfo.target = target;
        this._ghostContainerElement!.hidden = false;

        this.scrollHandler.dragMove(draggableInfo);

        const overContainerElem = utils.getParent(target, constants.CONTAINER_SELECTOR);
        let overDroppableElem = utils.getParent(target, constants.DROPPABLE_SELECTOR);

        // it's possible for the mouse to be over a "dead" area when dragging over
        // the position indicator, in this case we want to prevent a parent
        // container's droppable from being picked up
        if (!overContainerElem || !overContainerElem.contains(overDroppableElem)) {
            overDroppableElem = null;
        }

        const isLeavingContainer = this._currentOverContainerElem && overContainerElem !== this._currentOverContainerElem;
        const isLeavingDroppable = this._currentOverDroppableElem && overDroppableElem !== this._currentOverDroppableElem;
        const isOverContainer = Boolean(overContainerElem);

        if (isLeavingContainer) {
            this._currentOverContainer?.onDragLeaveContainer(draggableInfo);
            this._currentOverContainer = null;
            this._currentOverContainerElem = null;
            this._hideDropIndicator();
        }

        if (isOverContainer) {
            const container = this.containers.find(c => c.element === overContainerElem);
            if (!this._currentOverContainer && container) {
                container.onDragEnterContainer(draggableInfo);
            }

            this._currentOverContainer = container || null;
            this._currentOverContainerElem = overContainerElem;
        }

        if (isLeavingDroppable) {
            if (this._currentOverContainer) {
                this._currentOverContainer.onDragLeaveDroppable(overDroppableElem);
            }
            this._currentOverDroppableElem = null;
        }

        if (overDroppableElem) {
            const container = this._currentOverContainer;
            if (!container) {
                return;
            }

            // get position within the droppable
            const rect = overDroppableElem.getBoundingClientRect();
            const inTop = draggableInfo.pointerPosition.y < (rect.y + rect.height / 2);
            const inLeft = draggableInfo.pointerPosition.x < (rect.x + rect.width / 2);
            const position: DroppablePosition = `${inTop ? 'top' : 'bottom'}-${inLeft ? 'left' : 'right'}`;

            if (!this._currentOverDroppableElem) {
                container.onDragEnterDroppable(overDroppableElem, position);
            }

            if (overDroppableElem !== this._currentOverDroppableElem || position !== this._currentOverDroppablePosition) {
                this._currentOverDroppableElem = overDroppableElem;
                this._currentOverDroppablePosition = position;
                container.onDragOverDroppable(overDroppableElem, position);

                // container.getIndicatorPosition returns false if the drop is not allowed
                const indicatorPosition = container.getIndicatorPosition(draggableInfo, overDroppableElem, position);
                if (indicatorPosition) {
                    draggableInfo.insertIndex = indicatorPosition.insertIndex;
                    this._showDropIndicator(indicatorPosition);
                } else {
                    this._hideDropIndicator();
                }
            }
        }
    }

    _updateGhostElementPosition(): void {
        if (this.isDragging) {
            requestAnimationFrame(this._rafUpdateGhostElementPosition);
        }

        const {ghostInfo, draggableInfo} = this;
        if (draggableInfo && ghostInfo) {
            const left = draggableInfo.pointerPosition.x - ghostInfo.positionX - ghostInfo.anchorX;
            const top = draggableInfo.pointerPosition.y - ghostInfo.positionY - ghostInfo.anchorY;
            ghostInfo.element.style.transform = `translate3d(${left}px, ${top}px, 0)`;
        }
    }

    // direction = horizontal/vertical
    // horizontal = beforeElems shift left, afterElems shift right
    // vertical = afterElems shift down
    // position = above/below/left/right, used to place the indicator
    _showDropIndicator({direction, position, beforeElems, afterElems}: IndicatorPosition): void {
        const dropIndicator = this._dropIndicator!;

        // reset everything except insertIndex before re-displaying indicator
        this._hideDropIndicator({clearInsertIndex: false});

        const droppable = this._currentOverDroppableElem;
        if (!(droppable instanceof HTMLElement)) {
            return;
        }

        if (direction === 'horizontal') {
            beforeElems.forEach((elem) => {
                elem.style.transform = 'translate3d(-30px, 0, 0)';
                elem.style.transitionDuration = '250ms';
                this._transformedDroppables.push(elem);
            });

            afterElems.forEach((elem) => {
                elem.style.transform = 'translate3d(30px, 0, 0)';
                elem.style.transitionDuration = '250ms';
                this._transformedDroppables.push(elem);
            });

            let leftAdjustment = 0;
            const droppableStyles = getComputedStyle(droppable);
            // calculate position based on offset parent to avoid the transform
            // being accounted for
            const parentRect = droppable.offsetParent!.getBoundingClientRect();
            const offsetLeft = parentRect.left + droppable.offsetLeft;
            const offsetTop = parentRect.top + droppable.offsetTop;

            if (position === 'left') {
                leftAdjustment -= parseInt(droppableStyles.marginLeft);
            } else {
                leftAdjustment += droppable.offsetWidth + parseInt(droppableStyles.marginRight);
            }

            // account for indicator width
            leftAdjustment -= 2;

            const dropIndicatorParentRect = dropIndicator.parentElement!.getBoundingClientRect();
            const lastLeft = parseInt(dropIndicator.style.left);
            const lastTop = parseInt(dropIndicator.style.top);
            const newLeft = offsetLeft + leftAdjustment - dropIndicatorParentRect.left;
            const newTop = offsetTop - dropIndicatorParentRect.top;
            const newHeight = droppable.offsetHeight;

            // if indicator hasn't moved, keep it showing, otherwise wait for
            // the transform transitions to almost finish before re-positioning
            // and showing
            // NOTE: +- 1px is due to sub-pixel positioning of droppables
            if (
                newTop >= lastTop - 1 && newTop <= lastTop + 1 &&
                newLeft >= lastLeft - 1 && newLeft <= lastLeft + 1
            ) {
                dropIndicator.style.opacity = '1';
            } else {
                dropIndicator.style.opacity = '0';

                this._dropIndicatorTimeout = setTimeout(function () {
                    dropIndicator.style.width = '4px';
                    dropIndicator.style.height = `${newHeight}px`;
                    dropIndicator.style.left = `${newLeft}px`;
                    dropIndicator.style.top = `${newTop}px`;
                    dropIndicator.style.opacity = '1';
                }, 150);
            }
        }

        if (direction === 'vertical') {
            let transformSize = 60;
            let topElement: Element | null, bottomElement: Element | null;

            if (position === 'top') {
                topElement = utils.getPreviousSibling(droppable, constants.DROPPABLE_SELECTOR);
                bottomElement = droppable;
            } else {
                topElement = droppable;
                bottomElement = utils.getNextSibling(droppable, constants.DROPPABLE_SELECTOR);
            }

            // marginTop of the first element affects the offset of the
            // children so it needs to be taken into account
            const firstElement = (topElement || bottomElement)!.parentElement!.children[0] as HTMLElement;
            const firstElementStyles = getComputedStyle(firstElement);
            const firstTopMargin = parseInt(firstElementStyles.marginTop);

            const newWidth = droppable.offsetWidth;
            const newLeft = droppable.offsetLeft;
            let newTop: number;

            if (topElement && bottomElement) {
                const topElementStyles = getComputedStyle(topElement);
                const bottomElementStyles = getComputedStyle(bottomElement);

                const offsetTop = (bottomElement as HTMLElement).offsetTop;

                const topMargin = parseInt(topElementStyles.marginBottom);
                const bottomMargin = parseInt(bottomElementStyles.marginTop);
                const marginHeight = topMargin + bottomMargin;

                newTop = offsetTop - (marginHeight / 2) + firstTopMargin;
            } else if (topElement) {
                // at the bottom of the container
                newTop = (topElement as HTMLElement).offsetTop + (topElement as HTMLElement).offsetHeight + firstTopMargin;
            } else {
                // at the top of the container, place the indicator 0px from the top
                newTop = -26; // account for later adjustments and indicator height
                transformSize = 30; // halve normal adjustment because there's no gap needed between top element
            }

            // account for indicator height
            newTop -= 2;

            // vertical always pushes elements down
            newTop += 30;

            // if indicator hasn't moved, keep it showing, otherwise wait for
            // the transform transitions to almost finish before re-positioning
            // and showing
            // NOTE: +- 1px is due to sub-pixel positioning of droppables
            const lastLeft = parseInt(dropIndicator.style.left);
            const lastTop = parseInt(dropIndicator.style.top);

            if (
                newTop >= lastTop - 1 && newTop <= lastTop + 1 &&
                newLeft >= lastLeft - 1 && newLeft <= lastLeft + 1
            ) {
                dropIndicator.style.opacity = '1';
            } else {
                dropIndicator.style.opacity = '0';

                this._dropIndicatorTimeout = setTimeout(() => {
                    dropIndicator.style.height = '4px';
                    dropIndicator.style.width = `${newWidth}px`;
                    dropIndicator.style.left = `${newLeft}px`;
                    dropIndicator.style.top = `${newTop}px`;
                    dropIndicator.style.opacity = '1';
                }, 150);
            }

            // always update the droppable transforms so that re-positining in
            // the same place still moves the elements. Effectively a no-op if
            // the styles already exist
            beforeElems.forEach((elem) => {
                elem.style.transform = 'translate3d(0, 0, 0)';
                elem.style.transitionDuration = '250ms';
                this._transformedDroppables.push(elem);
            });

            afterElems.forEach((elem) => {
                elem.style.transform = `translate3d(0, ${transformSize}px, 0)`;
                elem.style.transitionDuration = '250ms';
                this._transformedDroppables.push(elem);
            });
        }
    }

    _hideDropIndicator({clearInsertIndex = true} = {}): void {
        // make sure the indicator isn't shown due to a running timeout
        clearTimeout(this._dropIndicatorTimeout);

        // clear droppable insert index unless instructed not to (eg, when
        // resetting the display before re-positioning the indicator)
        if (clearInsertIndex && this.draggableInfo) {
            delete this.draggableInfo.insertIndex;
        }

        // reset all transforms
        this._transformedDroppables.forEach((elem) => {
            elem.style.transform = '';
        });
        this._transformedDroppables = [];

        // hide drop indicator
        if (this._dropIndicator) {
            this._dropIndicator.style.opacity = '0';
        }
    }

    _resetDrag(): void {
        this.EE.emit('drag-start-canceled');
        this._hideDropIndicator();
        this._removeMoveListeners();
        this._removeReleaseListeners();

        this.scrollHandler.dragStop();

        if (this.grabbedElement) {
            this.grabbedElement.style.opacity = '';
        }

        this.isDragging = false;
        this._pointerId = null;
        this.grabbedElement = null;
        this.sourceContainer = null;

        if (this.ghostInfo) {
            this.ghostInfo.element.__reactRoot?.unmount();
            this.ghostInfo.element.remove();
            this.ghostInfo = null;
        }

        this.containers.forEach((container) => {
            container.onDragEnd();
        });

        this._restoreHoverClasses();

        utils.applyUserSelect(document.body, '');
        document.querySelectorAll<HTMLElement>('[data-kg="editor"] [data-lexical-editor]').forEach((el) => {
            el.style.cursor = '';
        });
    }

    _appendDropIndicator(): void {
        let dropIndicator = document.querySelector<HTMLElement>(`#${constants.DROP_INDICATOR_ID}`);
        if (!dropIndicator) {
            dropIndicator = document.createElement('div');
            dropIndicator.id = constants.DROP_INDICATOR_ID;
            // "rounded-full bg-green" kept as classes so Tailwind picks up usage
            dropIndicator.className = 'rounded-full bg-green';
            Object.assign(dropIndicator.style, {
                position: 'absolute',
                opacity: 0,
                width: '4px',
                height: '0',
                zIndex: constants.DROP_INDICATOR_ZINDEX,
                pointerEvents: 'none'
            });

            this.editorContainerElement.appendChild(dropIndicator);
        }

        this._dropIndicator = dropIndicator;
    }

    _removeDropIndicator(): void {
        this._dropIndicator?.remove();
    }

    _appendGhostContainerElement(): void {
        if (!this._ghostContainerElement) {
            const ghostContainerElement = document.createElement('div');
            ghostContainerElement.id = constants.GHOST_CONTAINER_ID;
            ghostContainerElement.style.position = 'fixed';
            ghostContainerElement.style.width = '100%';
            ghostContainerElement.style.zIndex = String(constants.DROP_INDICATOR_ZINDEX + 1);

            this.editorContainerElement.appendChild(ghostContainerElement);

            this._ghostContainerElement = ghostContainerElement;
        }
    }

    _removeGhostContainerElement(): void {
        this._ghostContainerElement?.remove();
    }

    _addGrabListeners(): void {
        this._addEventListener('pointerdown', this._onPointerDown);
    }

    _removeGrabListeners(): void {
        this._removeEventListener('pointerdown');
    }

    _addMoveListeners(): void {
        this._addEventListener('pointermove', this._onPointerMove, {passive: false});
        this._addEventListener('contextmenu', this._preventDefault, {passive: false});
        this._addEventListener('dragstart', this._preventDefault, {passive: false});
    }

    _removeMoveListeners(): void {
        this._removeEventListener('pointermove');
        this._removeEventListener('contextmenu');
        this._removeEventListener('dragstart');
    }

    _addReleaseListeners(): void {
        this._addEventListener('pointerup', this._onPointerUp);
        this._addEventListener('pointercancel', this._onPointerCancel);
    }

    _removeReleaseListeners(): void {
        this._removeEventListener('pointerup');
        this._removeEventListener('pointercancel');
    }

    _addKeyDownListeners(): void {
        this._addEventListener('keydown', this._onKeyDown);
    }

    _removeKeyDownListeners(): void {
        this._removeEventListener('keydown');
    }

    _addEventListener<K extends keyof DragDropEventMap>(e: K, method: (event: DragDropEventMap[K]) => void, options?: ListenerOptions): void {
        if (!this._eventHandlers[e]) {
            const handler = method.bind(this) as (event: Event) => void;
            this._eventHandlers[e] = {handler, options};
            document.addEventListener(e, handler, options);
        }
    }

    _removeEventListener(e: keyof DragDropEventMap): void {
        const event = this._eventHandlers[e];
        if (event) {
            document.removeEventListener(e, event.handler, event.options);
            delete this._eventHandlers[e];
        }
    }
}
