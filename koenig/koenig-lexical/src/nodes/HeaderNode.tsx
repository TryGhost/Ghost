import HeaderCardIcon from '../assets/icons/kg-card-type-header.svg?react';
import HeaderNodeComponent from './header/v2/HeaderNodeComponent';
import HeaderNodeComponentV1 from './header/v1/HeaderNodeComponent';
import KoenigCardWrapper from '../components/KoenigCardWrapper';
import MINIMAL_NODES from './MinimalNodes';
import {$isCardFieldEmpty} from '../utils/card-fields';
import {HeaderNode as BaseHeaderNode, type CardWidth, normalizeCardWidth} from '@tryghost/kg-default-nodes';
import {createCommand} from 'lexical';
import {withCardFields} from '../utils/withCardFields';

export const INSERT_HEADER_COMMAND = createCommand();

// one paragraph of text, saved without its <p>
const HEADER_TEXT = {nodes: MINIMAL_NODES, html: {firstChildInnerContent: true, allowBr: true}, singleParagraph: true};

export class HeaderNode extends withCardFields(BaseHeaderNode, {
    // The heading is bold already, so version 2 doesn't offer bold. Version 1
    // always has.
    header: {...HEADER_TEXT, enter: {focusField: 'subheader'}, hiddenFormats: card => (card.version === 1 ? [] : ['bold'])},
    subheader: HEADER_TEXT
}) {

    // We keep Header v1 here for testing and backwards compatibility
    // we keep it hidden in the Menu in Ghost but visible in the Demo to ensure it remains tested till we full deprecate it in the future
    static kgMenu = [
        {
            label: 'Header1',
            desc: 'Add a header',
            Icon: HeaderCardIcon,
            insertCommand: INSERT_HEADER_COMMAND,
            matches: ['v1_header', 'v1_heading'],
            priority: 11,
            insertParams: () => ({
                version: 1
            }),
            isHidden: ({config}) => {
                return config?.deprecated?.headerV1 ?? true;
            },
            shortcut: '/header'
        },
        {
            label: 'Header',
            desc: 'Add a header',
            Icon: HeaderCardIcon,
            insertCommand: INSERT_HEADER_COMMAND,
            matches: ['header', 'heading'],
            priority: 11,
            insertParams: () => ({
                version: 2
            }),
            shortcut: '/header'
        }
    ];

    getIcon() {
        return HeaderCardIcon;
    }

    getCardWidth(): CardWidth | undefined {
        const version = this.version;

        if (version === 1) {
            return 'full';
        }

        if (version === 2) {
            const layout = this.layout;
            return normalizeCardWidth(layout === 'split' ? 'full' : layout);
        }
    }

    decorate() {
        // for backwards compatibility with v1 cards
        if (this.version === 1) {
            return (
                <KoenigCardWrapper nodeKey={this.getKey()} width={this.getCardWidth()}>
                    <HeaderNodeComponentV1
                        backgroundImageSrc={this.backgroundImageSrc}
                        button={this.buttonEnabled}
                        buttonText={this.buttonText}
                        buttonUrl={this.buttonUrl}
                        header={this.header}
                        nodeKey={this.getKey()}
                        size={this.size}
                        subheader={this.subheader}
                        type={this.style}
                    />
                </KoenigCardWrapper>
            );
        }

        if (this.version === 2) {
            return (
                <KoenigCardWrapper nodeKey={this.getKey()} width={this.getCardWidth()}>
                    <HeaderNodeComponent
                        accentColor={this.accentColor}
                        alignment={this.alignment}
                        backgroundColor={this.backgroundColor}
                        backgroundImageHeight={this.backgroundImageHeight}
                        backgroundImageSrc={this.backgroundImageSrc}
                        backgroundImageWidth={this.backgroundImageWidth}
                        backgroundSize={this.backgroundSize}
                        buttonColor={this.buttonColor}
                        buttonEnabled={this.buttonEnabled}
                        buttonText={this.buttonText}
                        buttonTextColor={this.buttonTextColor}
                        buttonUrl={this.buttonUrl}
                        isSwapped={this.swapped}
                        layout={this.layout}
                        nodeKey={this.getKey()}
                        textColor={this.textColor}
                    />
                </KoenigCardWrapper>
            );
        }
    }

    // a header with nothing in it is removed when it is deselected
    isEmpty() {
        const hasText = !$isCardFieldEmpty(this, 'header') || !$isCardFieldEmpty(this, 'subheader');
        return !hasText && (!this.buttonEnabled || (!this.buttonText && !this.buttonUrl)) && !this.backgroundImageSrc;
    }
}

export const $createHeaderNode = (dataset) => {
    return new HeaderNode(dataset);
};

export function $isHeaderNode(node) {
    return node instanceof HeaderNode;
}
