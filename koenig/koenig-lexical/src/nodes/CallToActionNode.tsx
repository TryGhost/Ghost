import EmailCtaCardIcon from '../assets/icons/kg-card-type-email-cta.svg?react';
import KoenigCardWrapper from '../components/KoenigCardWrapper';
import {BASIC_NODES} from '../index.js';
import {CallToActionNode as BaseCallToActionNode, ExtendedHeadingNode, extendedHeadingNodeReplacement} from '@tryghost/kg-default-nodes';
import {CallToActionNodeComponent} from './CallToActionNodeComponent';
import {HeadingNode} from '@lexical/rich-text';
import {cleanBasicHtml} from '@tryghost/kg-clean-basic-html';
import {createCommand} from 'lexical';
import {generateNestedEditorHtml, populateNestedEditor, setupNestedEditor} from '../utils/nested-editors';

export const INSERT_CALL_TO_ACTION_COMMAND = createCommand();

export class CallToActionNode extends BaseCallToActionNode {
    __textValueEditor;
    __textValueEditorInitialState;
    __sponsorLabelEditor;
    __sponsorLabelEditorInitialState;

    static kgMenu = {
        label: 'Call to action',
        desc: 'Add a call to action to your post',
        Icon: EmailCtaCardIcon,
        insertCommand: INSERT_CALL_TO_ACTION_COMMAND,
        matches: ['cta', 'call-to-action', 'email', 'email-cta', 'ad', 'sponsored', 'hidden'],
        priority: 7,
        shortcut: '/cta',
        isHidden: () => false
    };

    getIcon() {
        return EmailCtaCardIcon;
    }

    constructor(dataset = {}, key) {
        super(dataset, key);

        // set up nested editor instances
        // HeadingNode lets the format toolbar offer H2/H3 inside the CTA text. It is
        // replaced as in the main editor, so headings copied there paste here
        setupNestedEditor(this, '__textValueEditor', {editor: dataset.callToActionHtmlEditor, nodes: [...BASIC_NODES, HeadingNode, ExtendedHeadingNode, extendedHeadingNodeReplacement]});
        setupNestedEditor(this, '__sponsorLabelEditor', {editor: dataset.sponsorLabelHtmlEditor, nodes: BASIC_NODES});

        // populate nested editors on initial construction
        if (!dataset.callToActionHtmlEditor && dataset.textValue) {
            populateNestedEditor(this, '__textValueEditor', `${dataset.textValue}`); // we serialize with no wrapper
        }
        if (!dataset.sponsorLabelHtmlEditor) {
            populateNestedEditor(this, '__sponsorLabelEditor', `${dataset.sponsorLabel || '<p><span style="white-space: pre-wrap;">SPONSORED</span></p>'}`);
        }
    }

    getDataset() {
        const dataset = super.getDataset();
        // client-side only data properties such as nested editors
        const self = this.getLatest();
        dataset.callToActionHtmlEditor = self.__textValueEditor;
        dataset.callToActionHtmlEditorInitialState = self.__textValueEditorInitialState;
        dataset.sponsorLabelHtmlEditor = self.__sponsorLabelEditor;
        dataset.sponsorLabelHtmlEditorInitialState = self.__sponsorLabelEditorInitialState;

        return dataset;
    }

    exportJSON() {
        const json = super.exportJSON();

        // convert nested editor instance back into HTML because `text` may not
        // be automatically updated when the nested editor changes
        if (this.__textValueEditor) {
            const html = generateNestedEditorHtml(this.__textValueEditor);
            const cleanedHtml = cleanBasicHtml(html, {allowBr: true});
            json.textValue = cleanedHtml;
        }

        if (this.__sponsorLabelEditor) {
            const html = generateNestedEditorHtml(this.__sponsorLabelEditor);
            const cleanedHtml = cleanBasicHtml(html, {allowBr: false});
            json.sponsorLabel = cleanedHtml;
        }

        return json;
    }

    decorate() {
        return (
            <KoenigCardWrapper
                nodeKey={this.getKey()}
                wrapperStyle={this.backgroundColor === 'none' ? 'wide' : 'regular'}
            >
                <CallToActionNodeComponent
                    alignment={this.alignment}
                    backgroundColor={this.backgroundColor}
                    buttonColor={this.buttonColor}
                    buttonText={this.buttonText}
                    buttonTextColor={this.buttonTextColor}
                    buttonUrl={this.buttonUrl}
                    hasSponsorLabel={this.hasSponsorLabel}
                    href={this.href}
                    htmlEditor={this.__textValueEditor}
                    htmlEditorInitialState={this.__textValueEditorInitialState}
                    imageUrl={this.imageUrl}
                    layout={this.layout}
                    linkColor={this.linkColor}
                    nodeKey={this.getKey()}
                    showButton={this.showButton}
                    showDividers={this.showDividers}
                    sponsorLabelHtmlEditor={this.__sponsorLabelEditor}
                    sponsorLabelHtmlEditorInitialState={this.__sponsorLabelEditorInitialState}
                    textValue={this.textValue}
                />
            </KoenigCardWrapper>
        );
    }
}

export function $createCallToActionNode(dataset) {
    return new CallToActionNode(dataset);
}

export function $isCallToActionNode(node) {
    return node instanceof CallToActionNode;
}
