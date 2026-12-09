import KoenigCardWrapper from '../components/KoenigCardWrapper';
import SignupCardIcon from '../assets/icons/kg-card-type-signup.svg?react';
import SignupNodeComponent from './SignupNodeComponent';
import {$isCardFieldEmpty} from '../utils/card-fields';
import {SignupNode as BaseSignupNode, type CardWidth, normalizeCardWidth} from '@tryghost/kg-default-nodes';
import {CARD_FIELDS} from '@tryghost/kg-card-fields';
import {createCommand} from 'lexical';
import {withCardFields} from '../utils/withCardFields';

export const INSERT_SIGNUP_COMMAND = createCommand();

// Enter moves down the card's three fields and then leaves the card
export class SignupNode extends withCardFields(BaseSignupNode, {
    // the heading is bold already
    header: {...CARD_FIELDS.signup.header, enter: {focusField: 'subheader'}, hiddenFormats: ['bold']},
    subheader: {...CARD_FIELDS.signup.header, enter: {focusField: 'disclaimer'}},
    disclaimer: {...CARD_FIELDS.signup.disclaimer, enter: 'leaveCard'}
}) {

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

    createDOM() {
        return document.createElement('div');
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
                    isSwapped={this.swapped}
                    labels={this.labels}
                    layout={this.layout}
                    nodeKey={this.getKey()}
                    textColor={this.textColor}
                />
            </KoenigCardWrapper>
        );
    }

    // a signup card with nothing in it is removed when it is deselected
    isEmpty() {
        return !this.__backgroundColor &&
            !this.__backgroundImageSrc &&
            !this.__buttonColor &&
            !this.__buttonText &&
            $isCardFieldEmpty(this, 'disclaimer') &&
            $isCardFieldEmpty(this, 'header') &&
            !this.__labels.length &&
            $isCardFieldEmpty(this, 'subheader');
    }
}

export const $createSignupNode = (dataset) => {
    return new SignupNode(dataset);
};

export function $isSignupNode(node) {
    return node instanceof SignupNode;
}
