import HeaderCardIcon from '../assets/icons/kg-card-type-header.svg?react';
import HeaderNodeComponent from './header/v2/HeaderNodeComponent';
import HeaderNodeComponentV1 from './header/v1/HeaderNodeComponent';
import KoenigCardWrapper from '../components/KoenigCardWrapper';
import MINIMAL_NODES from './MinimalNodes';
import {$canShowPlaceholderCurry} from '@lexical/text';
import {HeaderNode as BaseHeaderNode, type CardWidth, normalizeCardWidth} from '@tryghost/kg-default-nodes';
import {cleanBasicHtml} from '@tryghost/kg-clean-basic-html';
import {createCommand} from 'lexical';
import {generateNestedEditorHtml, populateNestedEditor, setupNestedEditor} from '../utils/nested-editors';

export const INSERT_HEADER_COMMAND = createCommand();

export class HeaderNode extends BaseHeaderNode {
    __headerEditor;
    __subheaderEditor;
    __headerEditorInitialState;
    __subheaderEditorInitialState;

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

    constructor(dataset = {}, key) {
        super(dataset, key);

        setupNestedEditor(this, '__headerEditor', {editor: dataset.headerTextEditor, nodes: MINIMAL_NODES});
        setupNestedEditor(this, '__subheaderEditor', {editor: dataset.subheaderTextEditor, nodes: MINIMAL_NODES});

        // populate nested editors on initial construction
        if (!dataset.headerTextEditor && dataset.header) {
            populateNestedEditor(this, '__headerEditor', `${dataset.header}`); // we serialize with no wrapper
        }
        if (!dataset.subheaderTextEditor && dataset.subheader) {
            populateNestedEditor(this, '__subheaderEditor', `${dataset.subheader}`); // we serialize with no wrapper
        }
    }

    exportJSON() {
        const json = super.exportJSON();

        if (this.__headerEditor) {
            const html = generateNestedEditorHtml(this.__headerEditor);
            const cleanedHtml = cleanBasicHtml(html, {firstChildInnerContent: true, allowBr: true});
            json.header = cleanedHtml;
        }

        if (this.__subheaderEditor) {
            const html = generateNestedEditorHtml(this.__subheaderEditor);
            const cleanedHtml = cleanBasicHtml(html, {firstChildInnerContent: true, allowBr: true});
            json.subheader = cleanedHtml;
        }

        return json;
    }

    getDataset() {
        const dataset = super.getDataset();

        // client-side only data properties such as nested editors
        const self = this.getLatest();
        dataset.headerTextEditor = self.__headerEditor;
        dataset.subheaderTextEditor = self.__subheaderEditor;
        return dataset;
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
                        headerTextEditor={this.__headerEditor}
                        headerTextEditorInitialState={this.__headerEditorInitialState}
                        nodeKey={this.getKey()}
                        size={this.size}
                        subheader={this.subheader}
                        subheaderTextEditor={this.__subheaderEditor}
                        subheaderTextEditorInitialState={this.__subheaderEditorInitialState}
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
                        header={this.header}
                        headerTextEditor={this.__headerEditor}
                        headerTextEditorState={this.__headerEditorInitialState}
                        isSwapped={this.swapped}
                        layout={this.layout}
                        nodeKey={this.getKey()}
                        subheader={this.subheader}
                        subheaderTextEditor={this.__subheaderEditor}
                        subheaderTextEditorInitialState={this.__subheaderEditorInitialState}
                        subheaderTextEditorState={this.__subheaderEditorInitialState}
                        textColor={this.textColor}
                    />
                </KoenigCardWrapper>
            );
        }
    }

    // override the default `isEmpty` check because we need to check the nested editors
    // rather than the data properties themselves
    isEmpty() {
        const isHtmlEmpty = this.__headerEditor.getEditorState().read($canShowPlaceholderCurry(false));
        const isSubHtmlEmpty = this.__subheaderEditor.getEditorState().read($canShowPlaceholderCurry(false));
        return isHtmlEmpty && isSubHtmlEmpty && (!this.buttonEnabled || (!this.buttonText && !this.buttonUrl)) && !this.backgroundImageSrc;
    }
}

export const $createHeaderNode = (dataset) => {
    return new HeaderNode(dataset);
};

export function $isHeaderNode(node) {
    return node instanceof HeaderNode;
}
