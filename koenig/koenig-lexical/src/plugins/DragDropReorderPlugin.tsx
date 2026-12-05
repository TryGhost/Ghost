import KoenigComposerContext from '../context/KoenigComposerContext.jsx';
import React from 'react';
import {$createImageNode} from '../nodes/ImageNode.jsx';
import {$createNodeSelection, $getNearestNodeFromDOMNode, $getNodeByKey, $isRootNode, $setSelection} from 'lexical';
import {$isKoenigCard} from '@tryghost/kg-default-nodes';
import {DragDropHandler} from '../utils/draggable/DragDropHandler.jsx';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {isCardDropAllowed} from '../utils/draggable/draggable-utils.js';
import {useIsDocumentEditable, useResetWhenReadOnly} from '../hooks/useIsDocumentEditable';
import {useKoenigSelectedCardContext} from '../context/KoenigSelectedCardContext';
import {useLexicalComposerContext} from '@lexical/react/LexicalComposerContext';

function preventDefault(event) {
    event.preventDefault();
}

// Every top-level block is a drop target. From Lexical 0.50 the editor also
// puts a zero-size <img data-lexical-decorator-boundary> outside a card that is
// the first or last block, so browsers keep painting a selection that ends next
// to it; that is no block.
const BLOCK_SELECTOR = ':scope > :not([data-lexical-decorator-boundary])';

// The top-level node a drop target element belongs to. Lexical resolves the
// root element itself to the root node, which can't take a sibling.
function $getDroppableNode(element) {
    const node = element ? $getNearestNodeFromDOMNode(element) : null;
    return node && !$isRootNode(node) ? node : null;
}

function useDragDropReorder(editor) {
    const koenig = React.useContext(KoenigComposerContext);
    const {setIsDragging, isEditingCard} = useKoenigSelectedCardContext();
    const isEditable = useIsDocumentEditable();

    const cardContainer = React.useRef(null);
    const skipOnDropEnd = React.useRef(false);

    // useRef because we need stable function references to pass into the drag drop container instance
    const onDragStart = React.useRef(() => {
        cardContainer.current.refresh();
        setIsDragging(true);
    });

    const onDragEnd = React.useRef(() => {
        setIsDragging(false);
    });

    const getDraggableInfo = React.useRef((draggableElement) => {
        let draggableInfo;

        editor.update(() => {
            const cardNode = $getNearestNodeFromDOMNode(draggableElement);

            if ($isKoenigCard(cardNode)) {
                const getIcon = cardNode.getIcon;
                draggableInfo = {
                    type: 'card',
                    nodeKey: cardNode.getKey(),
                    cardName: cardNode.getType(),
                    dataset: cardNode.getDataset(),
                    Icon: typeof getIcon === 'function' ? getIcon.call(cardNode) : undefined
                };
            }
        });

        return draggableInfo || false;
    });

    const createCardDragElement = React.useRef((draggableInfo) => {
        const {cardName, Icon} = draggableInfo;

        if (!cardName || cardName === 'image') {
            return;
        }

        const style = {
            top: '0',
            left: '-100%',
            zIndex: 10001,
            willChange: 'transform'
        };

        const ghost = document.createElement('div');
        // classes kept so Tailwind picks up usage
        ghost.className = 'absolute flex size-16 flex-col items-center justify-center rounded bg-white shadow-sm';
        Object.assign(ghost.style, style);

        const iconWrapper = document.createElement('div');
        iconWrapper.className = 'flex items-center';
        ghost.appendChild(iconWrapper);

        // Icon is a React component — render synchronously via flushSync
        const iconRoot = document.createElement('div');
        iconWrapper.appendChild(iconRoot);
        const reactRoot = createRoot(iconRoot);
        flushSync(() => {
            reactRoot.render(<Icon className="size-8" />);
        });

        // Store the React root so DragDropHandler can unmount it on cleanup
        ghost.__reactRoot = reactRoot;

        return ghost;
    });

    const getDropIndicatorPosition = React.useRef((draggableInfo, droppableElem, position) => {
        const droppables = Array.from(editor.getRootElement().querySelectorAll(BLOCK_SELECTOR));
        const droppableIndex = droppables.indexOf(droppableElem);
        const draggableIndex = droppables.indexOf(draggableInfo.element);

        // only allow card and image drops (images can be dragged out of a gallery)
        if (draggableInfo.type !== 'card' && draggableInfo.type !== 'image') {
            return false;
        }

        if (isCardDropAllowed(draggableIndex, droppableIndex, position)) {
            let insertIndex = droppableIndex;
            if (position.match(/bottom/)) {
                insertIndex += 1;
            }

            let beforeElems, afterElems;
            if (position.match(/bottom/)) {
                beforeElems = droppables.slice(0, droppableIndex + 1);
                afterElems = droppables.slice(droppableIndex + 1);
            } else {
                beforeElems = droppables.slice(0, droppableIndex);
                afterElems = droppables.slice(droppableIndex);
            }

            return {
                direction: 'vertical',
                position: position.match(/top/) ? 'top' : 'bottom',
                beforeElems,
                afterElems,
                insertIndex: insertIndex
            };
        }

        return false;
    });

    const onCardDrop = React.useRef((draggableInfo) => {
        if (draggableInfo.type !== 'card' && draggableInfo.type !== 'image') {
            return false;
        }

        const droppables = Array.from(editor.getRootElement().querySelectorAll(BLOCK_SELECTOR));
        const draggableIndex = droppables.indexOf(draggableInfo.element);

        if (isCardDropAllowed(draggableIndex, draggableInfo.insertIndex)) {
            let returnValue;

            editor.update(() => {
                // change card order on card drops
                if (draggableInfo.type === 'card') {
                    const draggedNode = $getNodeByKey(draggableInfo.nodeKey);

                    const dropAtEnd = draggableInfo.insertIndex >= droppables.length;
                    const targetNode = $getDroppableNode(droppables[dropAtEnd ? droppables.length - 1 : draggableInfo.insertIndex]);
                    if (!targetNode || !draggedNode) {
                        return;
                    }
                    if (dropAtEnd) {
                        targetNode.insertAfter(draggedNode);
                    } else {
                        targetNode.insertBefore(draggedNode);
                    }

                    // clear selection so we don't show any toolbars immediately and the
                    // cursor isn't left stranded somewhere else in the document
                    $setSelection(null);

                    // skip card removal as we're not moving a card inside another card
                    skipOnDropEnd.current = true;

                    returnValue = true;
                    return;
                }

                // insert new image node on image drops
                if (draggableInfo.type === 'image') {
                    const targetNode = $getDroppableNode(droppables[draggableInfo.insertIndex]);
                    if (!targetNode) {
                        return;
                    }
                    const imageNode = $createImageNode(draggableInfo.dataset);
                    targetNode.insertBefore(imageNode);

                    // select the newly inserted image card
                    const nodeSelection = $createNodeSelection();
                    nodeSelection.add(imageNode.getKey());
                    $setSelection(nodeSelection);

                    returnValue = true;
                    return;
                }
            });

            return returnValue;
        }
    });

    // a card can be dropped into another card which means we need to remove the original
    const onDropEnd = React.useRef((draggableInfo, success) => {
        // avoid removing the card if it's just a re-order or no move occurred
        if (skipOnDropEnd.current || !success || draggableInfo.type !== 'card') {
            skipOnDropEnd.current = false;
            return;
        }

        editor.update(() => {
            const cardNode = $getNodeByKey(draggableInfo.nodeKey);
            cardNode.remove(false);
        });
    });

    React.useEffect(() => {
        koenig.dragDropHandler = new DragDropHandler({
            editorContainerElement: koenig.editorContainerRef.current
        });

        cardContainer.current = koenig.dragDropHandler.registerContainer(editor.getRootElement(), {
            draggableSelector: ':scope > div', // cards
            droppableSelector: BLOCK_SELECTOR,
            onDragStart: onDragStart.current,
            onDragEnd: onDragEnd.current,
            getDraggableInfo: getDraggableInfo.current,
            createGhostElement: createCardDragElement.current,
            getIndicatorPosition: getDropIndicatorPosition.current,
            onDrop: onCardDrop.current,
            onDropEnd: onDropEnd.current
        });

        return () => {
            cardContainer.current = null;
            koenig.dragDropHandler?.destroy();
            delete koenig.dragDropHandler;
        };
    }, [editor, koenig]);

    React.useEffect(() => {
        return editor.registerUpdateListener(() => {
            // refresh drag/drop
            // TODO: can be made more performant by only refreshing when droppable
            // order changes or when sections are added/removed
            cardContainer.current?.refresh();
        });
    }, [editor]);

    // disable normal drag start events so they don't interfere with our custom drag handling
    React.useEffect(() => {
        return editor.registerRootListener((rootElement, prevRootElement) => {
            rootElement?.addEventListener('dragstart', preventDefault);
            prevRootElement?.removeEventListener('dragstart', preventDefault);
        });
    }, [editor]);

    // Disable drag-drop-reorder when editing a card, and in a read-only document, where the plugin
    // stays mounted to stop the browser's own drags. `koenig`: its container is made anew, enabled
    React.useEffect(() => {
        if (isEditingCard || !isEditable) {
            cardContainer.current?.disableDrag();
        } else {
            cardContainer.current?.enableDrag();
        }
    }, [isEditingCard, isEditable, koenig]);

    // a drag under way when the document goes read-only is abandoned, not dropped
    useResetWhenReadOnly(() => koenig.dragDropHandler?.cancelDrag());
}

export default function DragDropReorderPlugin() {
    const [editor] = useLexicalComposerContext();
    return useDragDropReorder(editor);
}
