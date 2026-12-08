import CalloutCardIcon from '../assets/icons/kg-card-type-callout.svg?react';
import KoenigCardWrapper from '../components/KoenigCardWrapper';
import MINIMAL_NODES from './MinimalNodes';
import {CalloutNode as BaseCalloutNode} from '@tryghost/kg-default-nodes';
import {CalloutNodeComponent} from './CalloutNodeComponent';
import {createCommand} from 'lexical';
import {withCardFields} from '../utils/withCardFields';

export const INSERT_CALLOUT_COMMAND = createCommand();

export class CalloutNode extends withCardFields(BaseCalloutNode, {
    calloutText: {nodes: MINIMAL_NODES, html: {allowBr: true}, singleParagraph: true, enter: 'leaveCard'}
}) {
    static kgMenu = [{
        label: 'Callout',
        desc: 'Info boxes that stand out',
        Icon: CalloutCardIcon,
        insertCommand: INSERT_CALLOUT_COMMAND,
        matches: ['callout'],
        priority: 9,
        shortcut: '/callout'
    }];

    getIcon() {
        return CalloutCardIcon;
    }

    decorate() {
        return (
            <KoenigCardWrapper nodeKey={this.getKey()}>
                <CalloutNodeComponent
                    backgroundColor={this.backgroundColor}
                    calloutEmoji={this.calloutEmoji}
                    nodeKey={this.getKey()}
                />
            </KoenigCardWrapper>
        );
    }
}

export const $createCalloutNode = (dataset) => {
    return new CalloutNode(dataset);
};

export function $isCalloutNode(node) {
    return node instanceof CalloutNode;
}
