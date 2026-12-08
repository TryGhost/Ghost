import BASIC_NODES from './BasicNodes';
import KoenigCardWrapper from '../components/KoenigCardWrapper';
import MINIMAL_NODES from './MinimalNodes';
import ToggleCardIcon from '../assets/icons/kg-card-type-toggle.svg?react';
import {$isCardFieldEmpty} from '../utils/card-fields';
import {ToggleNode as BaseToggleNode} from '@tryghost/kg-default-nodes';
import {ToggleNodeComponent} from './ToggleNodeComponent';
import {createCommand} from 'lexical';
import {withCardFields} from '../utils/withCardFields';

export const INSERT_TOGGLE_COMMAND = createCommand();

export class ToggleNode extends withCardFields(BaseToggleNode, {
    heading: {nodes: MINIMAL_NODES, html: {firstChildInnerContent: true, allowBr: true}, singleParagraph: true, enter: {focusField: 'content'}},
    content: {nodes: BASIC_NODES, html: {allowBr: true}}
}) {
    static kgMenu = [{
        label: 'Toggle',
        desc: 'Add collapsible content',
        Icon: ToggleCardIcon,
        insertCommand: INSERT_TOGGLE_COMMAND,
        matches: ['toggle', 'collapse'],
        priority: 12,
        shortcut: '/toggle'
    }];

    getIcon() {
        return ToggleCardIcon;
    }

    decorate() {
        return (
            <KoenigCardWrapper nodeKey={this.getKey()}>
                <ToggleNodeComponent nodeKey={this.getKey()} />
            </KoenigCardWrapper>
        );
    }

    // a toggle with nothing in either field is removed when it is deselected
    isEmpty() {
        return $isCardFieldEmpty(this, 'heading') && $isCardFieldEmpty(this, 'content');
    }
}

export const $createToggleNode = (dataset) => {
    return new ToggleNode(dataset);
};

export function $isToggleNode(node) {
    return node instanceof ToggleNode;
}
