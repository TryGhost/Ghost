import GalleryCardIcon from '../assets/icons/kg-card-type-gallery.svg?react';
import KoenigCardWrapper from '../components/KoenigCardWrapper';
import pick from 'lodash/pick';
import {GalleryNode as BaseGalleryNode} from '@tryghost/kg-default-nodes';
import {CARD_FIELDS} from '@tryghost/kg-card-fields';
import {GalleryNodeComponent} from './GalleryNodeComponent';
import {captionField} from '../utils/caption-field';
import {createCommand} from 'lexical';
import {withCardFields} from '../utils/withCardFields';

export const INSERT_GALLERY_COMMAND = createCommand();

export const MAX_IMAGES = 9;
export const MAX_PER_ROW = 3;

// ensure we don't save client-side only properties such as preview blob urls to the server
export const ALLOWED_IMAGE_PROPS = ['row', 'src', 'width', 'height', 'alt', 'caption', 'fileName'];

export function recalculateImageRows(images) {
    images.forEach((image, idx) => {
        image.row = Math.ceil((idx + 1) / MAX_PER_ROW) - 1;
    });
}

export class GalleryNode extends withCardFields(BaseGalleryNode, {caption: captionField(CARD_FIELDS.gallery.caption)}) {

    static kgMenu = [{
        label: 'Gallery',
        desc: 'Create an image gallery',
        Icon: GalleryCardIcon,
        insertCommand: INSERT_GALLERY_COMMAND,
        insertParams: {
            triggerFileDialog: true
        },
        matches: ['gallery'],
        priority: 5,
        shortcut: '/gallery'
    }];

    getIcon() {
        return GalleryCardIcon;
    }

    decorate() {
        return (
            <KoenigCardWrapper nodeKey={this.getKey()} width={'wide'}>
                <GalleryNodeComponent
                    nodeKey={this.getKey()}
                />
            </KoenigCardWrapper>
        );
    }

    // TODO: move to kg-default-nodes?
    setImages(images) {
        const datasetImages = images
            .slice(0, MAX_IMAGES)
            .map(image => pick(image, ALLOWED_IMAGE_PROPS));

        recalculateImageRows(datasetImages);
        this.images = datasetImages;
    }

    addImages(images) {
        const datasetImages = [...this.images, ...images]
            .slice(0, MAX_IMAGES)
            .map(image => pick(image, ALLOWED_IMAGE_PROPS));

        recalculateImageRows(datasetImages);
        this.images = datasetImages;
    }
}

export const $createGalleryNode = (dataset) => {
    return new GalleryNode(dataset);
};

export function $isGalleryNode(node) {
    return node instanceof GalleryNode;
}
