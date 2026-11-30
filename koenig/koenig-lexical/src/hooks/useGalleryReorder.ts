import KoenigComposerContext from '../context/KoenigComposerContext';
import React from 'react';
import pick from 'lodash/pick';
import {getImageFilenameFromSrc} from '../utils/getImageFilenameFromSrc';
import {isSameVisibility} from '../utils/visibility';
import type {DragDropHandler} from '../utils/draggable/DragDropHandler';
import type {DraggableInfo} from '../utils/draggable/ScrollHandler';
import type {GalleryImage} from '../types/GalleryImage';
import type {IndicatorPosition} from '../utils/draggable/DragDropContainer';
import type {Visibility} from '@tryghost/kg-default-nodes/visibility';

interface DragDropContainerRef {
    enableDrag: () => void;
    disableDrag: () => void;
    refresh: () => void;
    destroy: () => void;
}

interface UseGalleryReorderOptions {
    images: GalleryImage[];
    updateImages: (images: GalleryImage[]) => void;
    isSelected?: boolean;
    maxImages?: number;
    disabled?: boolean;
    getVisibility?: () => Visibility | undefined;
}

type ImageDraggableInfo = Extract<DraggableInfo, {type: 'card' | 'image'}>;

// images come from a gallery or from an image card
function isImageDrag(draggableInfo: DraggableInfo): draggableInfo is ImageDraggableInfo {
    return draggableInfo.type === 'image' || (draggableInfo.type === 'card' && draggableInfo.cardName === 'image');
}

// dragged image datasets carry the visibility of the card they came from
function getDatasetVisibility(draggableInfo: ImageDraggableInfo) {
    return draggableInfo.dataset.visibility as Visibility | undefined;
}

// getVisibility returns the gallery's current visibility. A gallery has one
// audience, so images only move in from cards with the same audience, and an
// image dragged out keeps the gallery's audience instead of becoming public.
export default function useGalleryReorder({images, updateImages, isSelected = false, maxImages = 9, disabled = false, getVisibility = () => undefined}: UseGalleryReorderOptions) {
    const koenig = React.useContext(KoenigComposerContext);

    const [containerRef, setContainerRef] = React.useState<HTMLElement | null>(null);
    const [isDraggedOver, setIsDraggedOver] = React.useState(false);
    const dragDropContainer = React.useRef<DragDropContainerRef | null>(null);
    const skipOnDragEndRef = React.useRef(false);

    const onDragStart = (draggableInfo: DraggableInfo) => {
        // enable dropping when an image is dragged in from outside of this card
        if (isImageDrag(draggableInfo) && draggableInfo.dataset.src && images.length !== maxImages && isSameVisibility(getDatasetVisibility(draggableInfo), getVisibility())) {
            dragDropContainer.current?.enableDrag();
        }
    };

    const onDragEnd = () => {
        setIsDraggedOver(false);
    };

    const onDragEnterContainer = () => {
        setIsDraggedOver(true);
    };

    const onDragLeaveContainer = () => {
        setIsDraggedOver(false);
    };

    const onDrop = (draggableInfo: DraggableInfo) => {
        // do not allow dropping of non-images
        if (!isImageDrag(draggableInfo)) {
            return false;
        }

        let updatedImages = [...images];
        let {insertIndex} = draggableInfo;
        const droppables = Array.from(containerRef!.querySelectorAll('[data-image]'));
        const draggableIndex = droppables.indexOf(draggableInfo.element);

        if (!updatedImages.length) {
            insertIndex = 0;
        }

        // external images must share the gallery's audience
        if (draggableIndex === -1 && !isSameVisibility(getDatasetVisibility(draggableInfo), getVisibility())) {
            return false;
        }

        if (isDropAllowed(draggableIndex, insertIndex!)) {
            if (draggableIndex === -1) {
                // external image being added
                // the gallery's own visibility applies, so drop the image card's copy
                const dataset: GalleryImage & {visibility?: Visibility} = {...draggableInfo.dataset};
                delete dataset.visibility;
                const img = draggableInfo.element.querySelector(`img[src="${dataset.src}"]`) as HTMLImageElement | null;

                // image card datasets may not have all of the details we need but we can fill them in
                dataset.width = dataset.width || img?.naturalWidth;
                dataset.height = dataset.height || img?.naturalHeight;
                dataset.fileName = dataset?.fileName || (dataset.src ? getImageFilenameFromSrc(dataset.src) : undefined);

                updatedImages.splice(insertIndex!, 0, dataset);
            } else {
                // internal image being re-ordered
                const draggableDataset = draggableInfo.dataset as {src: string};
                const draggedImage = updatedImages.find(i => i.src === draggableDataset.src);
                const accountForRemoval = draggableIndex < insertIndex! && insertIndex! ? -1 : 0;
                updatedImages = updatedImages.filter(i => i !== draggedImage);
                updatedImages.splice(insertIndex! + accountForRemoval, 0, draggedImage!);
            }

            updateImages(updatedImages);
            dragDropContainer.current?.refresh();

            skipOnDragEndRef.current = true;
            return true;
        }

        return false;
    };

    // if an image is dragged out of a gallery we need to remove it
    const onDropEnd = (draggableInfo: DraggableInfo, success: boolean) => {
        if (skipOnDragEndRef.current || !success) {
            skipOnDragEndRef.current = false;
            return;
        }

        // every container is notified when a drag ends, so ignore drags that
        // started elsewhere - another gallery may hold an image with the same src
        if (!isImageDrag(draggableInfo) || !containerRef!.contains(draggableInfo.element)) {
            return;
        }

        const draggableDataset = draggableInfo.dataset as {src: string};
        const image = images.find(i => i.src === draggableDataset.src);
        if (image) {
            const updatedImages = images.filter(i => i !== image);
            updateImages(updatedImages);
            dragDropContainer.current?.refresh();
        }
    };

    const getDraggableInfo = (draggableElement: HTMLElement) => {
        const src = draggableElement.querySelector('img')!.getAttribute('src')!;
        const image = images.find(i => i.src === src) || images.find(i => i.previewSrc === src);
        if (image) {
            return {
                type: 'image' as const,
                dataset: {
                    ...pick(image, ['fileName', 'src', 'row', 'width', 'height', 'caption']),
                    visibility: getVisibility()
                }
            };
        }

        return {};
    };

    const getIndicatorPosition = (draggableInfo: DraggableInfo, droppableElem: Element, position: string): IndicatorPosition | false => {
        // do not allow dropping of non-images
        if (!isImageDrag(draggableInfo)) {
            return false;
        }

        const row = droppableElem.closest('[data-row]');
        const droppables = Array.from(containerRef!.querySelectorAll('[data-image]'));
        const draggableIndex = droppables.indexOf(draggableInfo.element);
        const droppableIndex = droppables.indexOf(droppableElem);

        if (row && isDropAllowed(draggableIndex, droppableIndex, position)) {
            const rowImages = Array.from(row.querySelectorAll('[data-image]'));
            const rowDroppableIndex = rowImages.indexOf(droppableElem);
            let insertIndex = droppableIndex;
            const beforeElems: HTMLElement[] = [];
            const afterElems: HTMLElement[] = [];

            rowImages.forEach((image, index) => {
                if (index < rowDroppableIndex) {
                    beforeElems.push(image as HTMLElement);
                }

                if (index === rowDroppableIndex) {
                    if (position.match(/left/)) {
                        afterElems.push(image as HTMLElement);
                    } else {
                        beforeElems.push(image as HTMLElement);
                    }
                }

                if (index > rowDroppableIndex) {
                    afterElems.push(image as HTMLElement);
                }
            });

            if (position.match(/right/)) {
                insertIndex += 1;
            }

            return {
                direction: 'horizontal',
                position: position.match(/left/) ? 'left' : 'right',
                beforeElems,
                afterElems,
                insertIndex
            };
        } else {
            return false;
        }
    };

    const isDropAllowed = (draggableIndex: number, droppableIndex: number, position = ''): boolean => {
        if (draggableIndex === -1) {
            return true;
        }

        if (draggableIndex === droppableIndex || typeof droppableIndex === 'undefined') {
            return false;
        }

        if (position.match(/left/)) {
            droppableIndex -= 1;
        }

        if (position.match(/right/)) {
            droppableIndex += 1;
        }

        return droppableIndex !== draggableIndex;
    };

    React.useEffect(() => {
        if (isSelected) {
            dragDropContainer.current?.enableDrag();
        } else {
            dragDropContainer.current?.disableDrag();
        }
    }, [isSelected, containerRef]);

    React.useEffect(() => {
        const galleryElem = containerRef;

        if (!galleryElem || !koenig?.dragDropHandler) {
            return;
        }

        dragDropContainer.current = (koenig.dragDropHandler as DragDropHandler).registerContainer(
            galleryElem,
            {
                draggableSelector: '[data-image]',
                droppableSelector: '[data-image]',
                isDragEnabled: !disabled && images.length > 0,
                onDragStart,
                onDragEnd,
                onDragEnterContainer,
                onDragLeaveContainer,
                getDraggableInfo,
                getIndicatorPosition,
                onDrop,
                onDropEnd
            }
        );

        return () => {
            if (dragDropContainer.current) {
                dragDropContainer.current.destroy();
                dragDropContainer.current = null;
            }
        };

        // we want to be specific about when we want the drag/drop handler to
        // be set up or refreshed so we disable the exhaustive-deps rule here
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [containerRef, images, koenig.dragDropHandler]);

    return {setContainerRef, isDraggedOver};
}
