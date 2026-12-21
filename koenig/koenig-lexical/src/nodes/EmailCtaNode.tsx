import BASIC_NODES from './BasicNodes';
import EmailCtaCardIcon from '../assets/icons/kg-card-type-email-cta.svg?react';
import EmailIndicatorIcon from '../assets/icons/kg-indicator-email.svg?react';
import KoenigCardWrapper from '../components/KoenigCardWrapper';
import {$isCardFieldEmpty} from '../utils/card-fields';
import {EmailCtaNode as BaseEmailCtaNode} from '@tryghost/kg-default-nodes';
import {EmailCtaNodeComponent} from './EmailCtaNodeComponent';
import {createCommand} from 'lexical';
import {replacementStrings} from '../plugins/ReplacementStringsPlugin';
import {withCardFields} from '../utils/withCardFields';

export const INSERT_EMAIL_CTA_COMMAND = createCommand();

export class EmailCtaNode extends withCardFields(BaseEmailCtaNode, {
    html: {nodes: BASIC_NODES, html: {removeCodeWrappers: true, allowBr: true}, behaviours: [replacementStrings]}
}) {
    static kgMenu = {
        label: 'Email call to action',
        desc: 'Target free or paid members with a CTA',
        Icon: EmailCtaCardIcon,
        insertCommand: INSERT_EMAIL_CTA_COMMAND,
        matches: ['email', 'cta', 'email-cta'],
        priority: 7,
        postType: 'post',
        shortcut: '/email-cta',
        isHidden: ({config}) => {
            return config?.deprecated?.emailCta ?? true;
        }
    };

    getIcon() {
        return EmailCtaCardIcon;
    }

    decorate() {
        return (
            <KoenigCardWrapper
                IndicatorIcon={EmailIndicatorIcon}
                nodeKey={this.getKey()}
                wrapperStyle="wide"
            >
                <EmailCtaNodeComponent
                    alignment={this.alignment}
                    buttonText={this.buttonText}
                    buttonUrl={this.buttonUrl}
                    nodeKey={this.getKey()}
                    segment={this.__segment}
                    showButton={this.showButton}
                    showDividers={this.showDividers}
                />
            </KoenigCardWrapper>
        );
    }

    // an email call to action with no text and no button is removed when it is deselected
    isEmpty() {
        return $isCardFieldEmpty(this, 'html') && (!this.showButton || (!this.buttonText && !this.buttonUrl));
    }
}

export function $createEmailCtaNode() {
    return new EmailCtaNode();
}

export function $isEmailCtaNode(node) {
    return node instanceof EmailCtaNode;
}
