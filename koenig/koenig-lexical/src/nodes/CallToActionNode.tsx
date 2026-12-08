import EmailCtaCardIcon from '../assets/icons/kg-card-type-email-cta.svg?react';
import KoenigCardWrapper from '../components/KoenigCardWrapper';
import {CallToActionNode as BaseCallToActionNode} from '@tryghost/kg-default-nodes';
import {CARD_FIELDS} from '@tryghost/kg-card-fields';
import {CallToActionNodeComponent} from './CallToActionNodeComponent';
import {createCommand} from 'lexical';
import {replacementStrings} from '../plugins/ReplacementStringsPlugin';
import {withCardFields} from '../utils/withCardFields';

export const INSERT_CALL_TO_ACTION_COMMAND = createCommand();

export class CallToActionNode extends withCardFields(BaseCallToActionNode, {
    sponsorLabel: CARD_FIELDS['call-to-action'].sponsorLabel,
    textValue: {...CARD_FIELDS['call-to-action'].textValue, behaviours: [replacementStrings]}
}) {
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
                    imageUrl={this.imageUrl}
                    layout={this.layout}
                    linkColor={this.linkColor}
                    nodeKey={this.getKey()}
                    showButton={this.showButton}
                    showDividers={this.showDividers}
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
