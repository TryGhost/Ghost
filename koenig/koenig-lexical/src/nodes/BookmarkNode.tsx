import BookmarkCardIcon from '../assets/icons/kg-card-type-bookmark.svg?react';
import KoenigCardWrapper from '../components/KoenigCardWrapper';
import {BookmarkNode as BaseBookmarkNode} from '@tryghost/kg-default-nodes';
import {BookmarkNodeComponent} from './BookmarkNodeComponent';
import {CARD_FIELDS} from '@tryghost/kg-card-fields';
import {captionField} from '../utils/caption-field';
import {createCommand} from 'lexical';
import {withCardFields} from '../utils/withCardFields';

export const INSERT_BOOKMARK_COMMAND = createCommand();

export class BookmarkNode extends withCardFields(BaseBookmarkNode, {caption: captionField(CARD_FIELDS.bookmark.caption)}) {
    __createdWithUrl;

    static kgMenu = [{
        label: 'Bookmark',
        desc: 'Embed a link as a visual bookmark',
        Icon: BookmarkCardIcon,
        insertCommand: INSERT_BOOKMARK_COMMAND,
        matches: ['bookmark'],
        queryParams: ['url'],
        priority: 4,
        shortcut: '/bookmark [url]'
    }];

    getIcon() {
        return BookmarkCardIcon;
    }

    constructor(dataset = {}, key) {
        super(dataset, key);

        this.__createdWithUrl = !!dataset.url && !dataset.metadata;
    }

    decorate() {
        return (
            <KoenigCardWrapper nodeKey={this.getKey()}>
                <BookmarkNodeComponent
                    author={this.author}
                    createdWithUrl={this.__createdWithUrl}
                    description={this.description}
                    icon={this.icon}
                    nodeKey={this.getKey()}
                    publisher={this.publisher}
                    thumbnail={this.thumbnail}
                    title={this.title}
                    url={this.url}
                />
            </KoenigCardWrapper>
        );
    }
}

export const $createBookmarkNode = (dataset) => {
    return new BookmarkNode(dataset);
};

export function $isBookmarkNode(node) {
    return node instanceof BookmarkNode;
}
