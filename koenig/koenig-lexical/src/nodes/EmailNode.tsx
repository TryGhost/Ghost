import BASIC_NODES from './BasicNodes';
import EmailCardIcon from '../assets/icons/kg-card-type-email.svg?react';
import EmailIndicatorIcon from '../assets/icons/kg-indicator-email.svg?react';
import KoenigCardWrapper from '../components/KoenigCardWrapper';
import {$isCardFieldEmpty} from '../utils/card-fields';
import {EmailNode as BaseEmailNode} from '@tryghost/kg-default-nodes';
import {EmailNodeComponent} from './EmailNodeComponent';
import {createCommand} from 'lexical';
import {replacementStrings} from '../plugins/ReplacementStringsPlugin';
import {withCardFields} from '../utils/withCardFields';

export const INSERT_EMAIL_COMMAND = createCommand();

export class EmailNode extends withCardFields(BaseEmailNode, {
    html: {
        nodes: BASIC_NODES,
        html: {removeCodeWrappers: false, allowBr: true},
        defaultHtml: '<p>Hey <code>{first_name, "there"}</code>,</p>',
        behaviours: [replacementStrings]
    }
}) {
    static kgMenu = [{
        label: 'Email content',
        desc: 'Only visible when delivered by email',
        Icon: EmailCardIcon,
        insertCommand: INSERT_EMAIL_COMMAND,
        matches: ['email content', 'only email'],
        priority: 8,
        postType: 'post',
        shortcut: '/email'
    }];

    getIcon() {
        return EmailCardIcon;
    }

    decorate() {
        return (
            <KoenigCardWrapper
                IndicatorIcon={EmailIndicatorIcon}
                nodeKey={this.getKey()}
                wrapperStyle="wide"
            >
                <EmailNodeComponent
                    nodeKey={this.getKey()}
                />
            </KoenigCardWrapper>
        );
    }

    // an email card with no text is removed when it is deselected
    isEmpty() {
        return $isCardFieldEmpty(this, 'html');
    }
}

export const $createEmailNode = (dataset) => {
    return new EmailNode(dataset);
};

export function $isEmailNode(node) {
    return node instanceof EmailNode;
}
