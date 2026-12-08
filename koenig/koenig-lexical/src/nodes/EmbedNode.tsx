import CodePenIcon from '../assets/icons/kg-card-type-codepen.svg?react';
import EmbedCardIcon from '../assets/icons/kg-card-type-other.svg?react';
import KoenigCardWrapper from '../components/KoenigCardWrapper';
import SoundCloudIcon from '../assets/icons/kg-card-type-soundcloud.svg?react';
import SpotifyIcon from '../assets/icons/kg-card-type-spotify.svg?react';
import VimeoIcon from '../assets/icons/kg-card-type-vimeo.svg?react';
import XIcon from '../assets/icons/kg-card-type-x.svg?react';
import YouTubeIcon from '../assets/icons/kg-card-type-youtube.svg?react';
import {EmbedNode as BaseEmbedNode} from '@tryghost/kg-default-nodes';
import {CARD_FIELDS} from '@tryghost/kg-card-fields';
import {EmbedNodeComponent} from './EmbedNodeComponent';
import {captionField} from '../utils/caption-field';
import {createCommand} from 'lexical';
import {withCardFields} from '../utils/withCardFields';

export const INSERT_EMBED_COMMAND = createCommand();

export class EmbedNode extends withCardFields(BaseEmbedNode, {caption: captionField(CARD_FIELDS.embed.caption)}) {
    __createdWithUrl;

    static kgMenu = [{
        section: 'Embeds',
        label: 'Other...',
        desc: '/embed [url]',
        Icon: EmbedCardIcon,
        insertCommand: INSERT_EMBED_COMMAND,
        matches: ['embed'],
        queryParams: ['url'],
        priority: 100,
        shortcut: '/embed [url]',
        isHidden: ({config}) => config?.editorType === 'email'
    },
    {
        section: 'Embeds',
        label: 'YouTube',
        desc: '/youtube [video url]',
        Icon: YouTubeIcon,
        insertCommand: INSERT_EMBED_COMMAND,
        queryParams: ['url'],
        matches: ['youtube'],
        priority: 1,
        shortcut: '/youtube [url]'
    },
    {
        section: 'Embeds',
        label: 'X (formerly Twitter)',
        desc: '/twitter [tweet url]',
        Icon: XIcon,
        insertCommand: INSERT_EMBED_COMMAND,
        queryParams: ['url'],
        matches: ['twitter', 'x'],
        priority: 3,
        shortcut: '/twitter [url]',
        isHidden: ({config}) => config?.editorType === 'email'
    },
    {
        section: 'Embeds',
        label: 'Vimeo',
        desc: '/vimeo [video url]',
        Icon: VimeoIcon,
        insertCommand: INSERT_EMBED_COMMAND,
        queryParams: ['url'],
        matches: ['vimeo'],
        priority: 4,
        shortcut: '/vimeo [url]',
        isHidden: ({config}) => config?.editorType === 'email'
    },
    {
        section: 'Embeds',
        label: 'CodePen',
        desc: '/codepen [pen url]',
        Icon: CodePenIcon,
        insertCommand: INSERT_EMBED_COMMAND,
        queryParams: ['url'],
        matches: ['codepen'],
        priority: 5,
        shortcut: '/codepen [url]',
        isHidden: ({config}) => config?.editorType === 'email'
    },
    {
        section: 'Embeds',
        label: 'Spotify',
        desc: '/spotify [track or playlist url]',
        Icon: SpotifyIcon,
        insertCommand: INSERT_EMBED_COMMAND,
        queryParams: ['url'],
        matches: ['spotify'],
        priority: 6,
        shortcut: '/spotify [url]',
        isHidden: ({config}) => config?.editorType === 'email'
    },
    {
        section: 'Embeds',
        label: 'SoundCloud',
        desc: '/soundcloud [track or playlist url]',
        Icon: SoundCloudIcon,
        insertCommand: INSERT_EMBED_COMMAND,
        queryParams: ['url'],
        matches: ['soundcloud'],
        priority: 7,
        shortcut: '/soundcloud [url]',
        isHidden: ({config}) => config?.editorType === 'email'
    }];

    getIcon() {
        return EmbedCardIcon;
    }

    constructor(dataset = {}, key) {
        super(dataset, key);

        this.__createdWithUrl = !!dataset.url && !dataset.html;
    }

    decorate() {
        return (
            <KoenigCardWrapper nodeKey={this.getKey()}>
                <EmbedNodeComponent
                    createdWithUrl={this.__createdWithUrl}
                    embedType={this.embedType}
                    html={this.html}
                    metadata={this.metadata}
                    nodeKey={this.getKey()}
                    url={this.url}
                />
            </KoenigCardWrapper>
        );
    }
}

export const $createEmbedNode = (dataset) => {
    return new EmbedNode(dataset);
};

export function $isEmbedNode(node) {
    return node instanceof EmbedNode;
}
