import KoenigCardWrapper from '../components/KoenigCardWrapper';
import MINIMAL_NODES from './MinimalNodes';
import SignupCardIcon from '../assets/icons/kg-card-type-signup.svg?react';
import SignupNodeComponent from './SignupNodeComponent';
import {$canShowPlaceholderCurry} from '@lexical/text';
import {SignupNode as BaseSignupNode, type CardWidth, normalizeCardWidth} from '@tryghost/kg-default-nodes';
import {cleanBasicHtml} from '@tryghost/kg-clean-basic-html';
import {createCommand} from 'lexical';
import {generateNestedEditorHtml, populateNestedEditor, setupNestedEditor} from '../utils/nested-editors';

export const INSERT_SIGNUP_COMMAND = createCommand();

export class SignupNode extends BaseSignupNode {
    __disclaimerEditor;
    __disclaimerEditorInitialState;
    __headerEditor;
    __headerEditorInitialState;
    __subheaderEditor;
    __subheaderEditorInitialState;

    static kgMenu = {
        label: 'Signup',
        desc: 'Convert visitors into members',
        Icon: SignupCardIcon,
        insertCommand: INSERT_SIGNUP_COMMAND,
        matches: ['signup', 'subscribe'],
        priority: 10,
        isHidden: ({config}) => {
            const isMembersEnabled = config?.membersEnabled;
            return !(isMembersEnabled);
        },
        insertParams: ({config}) => ({
            header: config?.siteTitle ? `Sign up for ${config.siteTitle}` : '',
            subheader: config?.siteDescription || '',
            disclaimer: 'No spam. Unsubscribe anytime.'
        }),
        shortcut: '/signup'
    };

    getIcon() {
        return SignupCardIcon;
    }

    constructor(dataset = {}, key) {
        super(dataset, key);

        setupNestedEditor(this, '__headerEditor', {editor: dataset.headerTextEditor, nodes: MINIMAL_NODES});
        setupNestedEditor(this, '__subheaderEditor', {editor: dataset.subheaderTextEditor, nodes: MINIMAL_NODES});
        setupNestedEditor(this, '__disclaimerEditor', {editor: dataset.disclaimerTextEditor, nodes: MINIMAL_NODES});

        // populate nested editors on initial construction
        if (!dataset.headerTextEditor && dataset.header) {
            populateNestedEditor(this, '__headerEditor', `${dataset.header}`);
        }

        // populate nested editors on initial construction
        if (!dataset.subheaderTextEditor && dataset.subheader) {
            populateNestedEditor(this, '__subheaderEditor', `${dataset.subheader}`);
        }

        // populate nested editors on initial construction
        if (!dataset.disclaimerTextEditor && dataset.disclaimer) {
            populateNestedEditor(this, '__disclaimerEditor', `${dataset.disclaimer}`);
        }
    }

    exportJSON() {
        const json = super.exportJSON();

        if (this.__disclaimerEditor) {
            const html = generateNestedEditorHtml(this.__disclaimerEditor);
            const cleanedHtml = cleanBasicHtml(html, {firstChildInnerContent: true, allowBr: true});
            json.disclaimer = cleanedHtml;
        }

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

    createDOM() {
        return document.createElement('div');
    }

    getDataset() {
        const dataset = super.getDataset();
        const self = this.getLatest();

        dataset.disclaimerTextEditor = self.__disclaimerEditor;
        dataset.headerTextEditor = self.__headerEditor;
        dataset.subheaderTextEditor = self.__subheaderEditor;

        return dataset;
    }

    getCardWidth(): CardWidth | undefined {
        const layout = this.layout;
        return normalizeCardWidth(layout === 'split' ? 'full' : layout);
    }

    decorate() {
        return (
            <KoenigCardWrapper nodeKey={this.getKey()} width={this.getCardWidth()}>
                <SignupNodeComponent
                    alignment={this.alignment}
                    backgroundColor={this.backgroundColor}
                    backgroundImageSrc={this.backgroundImageSrc}
                    backgroundSize={this.backgroundSize}
                    buttonColor={this.buttonColor}
                    buttonText={this.buttonText}
                    buttonTextColor={this.buttonTextColor}
                    disclaimer={this.disclaimer}
                    disclaimerTextEditor={this.__disclaimerEditor}
                    disclaimerTextEditorInitialState={this.__disclaimerEditorInitialState}
                    header={this.header}
                    headerTextEditor={this.__headerEditor}
                    headerTextEditorInitialState={this.__headerEditorInitialState}
                    isSwapped={this.swapped}
                    labels={this.labels}
                    layout={this.layout}
                    nodeKey={this.getKey()}
                    subheader={this.subheader}
                    subheaderTextEditor={this.__subheaderEditor}
                    subheaderTextEditorInitialState={this.__subheaderEditorInitialState}
                    textColor={this.textColor}
                />
            </KoenigCardWrapper>
        );
    }

    // override the default `isEmpty` check because we need to check the nested editors
    // rather than the data properties themselves
    isEmpty() {
        const isHeaderEmpty = this.__headerEditor.getEditorState().read($canShowPlaceholderCurry(false));
        const isSubheaderEmpty = this.__subheaderEditor.getEditorState().read($canShowPlaceholderCurry(false));
        const isDisclaimerEmpty = this.__disclaimerEditor.getEditorState().read($canShowPlaceholderCurry(false));

        return !this.__backgroundColor &&
            !this.__backgroundImageSrc &&
            !this.__buttonColor &&
            !this.__buttonText &&
            isDisclaimerEmpty &&
            isHeaderEmpty &&
            !this.__labels.length &&
            isSubheaderEmpty;
    }
}

export const $createSignupNode = (dataset) => {
    return new SignupNode(dataset);
};

export function $isSignupNode(node) {
    return node instanceof SignupNode;
}
