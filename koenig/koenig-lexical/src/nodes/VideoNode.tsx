import KoenigCardWrapper from '../components/KoenigCardWrapper';
import VideoCardIcon from '../assets/icons/kg-card-type-video.svg?react';
import {VideoNode as BaseVideoNode, normalizeCardWidth} from '@tryghost/kg-default-nodes';
import {CARD_FIELDS} from '@tryghost/kg-card-fields';
import {VideoNodeComponent} from './VideoNodeComponent';
import {captionField} from '../utils/caption-field';
import {createCommand} from 'lexical';
import {withCardFields} from '../utils/withCardFields';

export const INSERT_VIDEO_COMMAND = createCommand();

export class VideoNode extends withCardFields(BaseVideoNode, {caption: captionField(CARD_FIELDS.video.caption)}) {
    // transient properties used to control node behaviour
    __triggerFileDialog = false;
    __initialFile = null;

    static kgMenu = [{
        label: 'Video',
        desc: 'Upload and play a video file',
        Icon: VideoCardIcon,
        insertCommand: INSERT_VIDEO_COMMAND,
        insertParams: {
            triggerFileDialog: true
        },
        matches: ['video'],
        priority: 13,
        shortcut: '/video'
    }];

    static uploadType = 'video';

    getIcon() {
        return VideoCardIcon;
    }

    constructor(dataset = {}, key) {
        super(dataset, key);

        const {triggerFileDialog, initialFile} = dataset;

        // don't trigger the file dialog when rendering if we've already been given a url
        this.__triggerFileDialog = !dataset.src && triggerFileDialog;

        this.__initialFile = initialFile || null;
    }

    set triggerFileDialog(shouldTrigger) {
        const writable = this.getWritable();
        writable.__triggerFileDialog = shouldTrigger;
    }

    decorate() {
        const cardWidth = normalizeCardWidth(this.cardWidth) ?? 'regular';

        return (
            <KoenigCardWrapper nodeKey={this.getKey()} width={cardWidth}>
                <VideoNodeComponent
                    cardWidth={cardWidth}
                    customThumbnail={this.customThumbnailSrc}
                    height={this.height}
                    initialFile={this.__initialFile}
                    isLoopChecked={this.loop}
                    nodeKey={this.getKey()}
                    src={this.src}
                    thumbnail={this.thumbnailSrc}
                    totalDuration={this.formattedDuration}
                    triggerFileDialog={this.__triggerFileDialog}
                    width={this.width}
                />
            </KoenigCardWrapper>
        );
    }
}

export const $createVideoNode = (dataset) => {
    return new VideoNode(dataset);
};

export function $isVideoNode(node) {
    return node instanceof VideoNode;
}
