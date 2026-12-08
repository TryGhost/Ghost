import CodeBlockIcon from '../assets/icons/kg-card-type-gen-embed.svg?react';
import KoenigCardWrapper from '../components/KoenigCardWrapper';
import {CodeBlockNode as BaseCodeBlockNode} from '@tryghost/kg-default-nodes';
import {CARD_FIELDS} from '@tryghost/kg-card-fields';
import {CodeBlockNodeComponent} from './CodeBlockNodeComponent';
import {captionField} from '../utils/caption-field';
import {createCommand} from 'lexical';
import {withCardFields} from '../utils/withCardFields';

export const INSERT_CODE_BLOCK_COMMAND = createCommand();

export class CodeBlockNode extends withCardFields(BaseCodeBlockNode, {caption: captionField(CARD_FIELDS.codeblock.caption)}) {
    // transient properties used to control node behaviour
    __openInEditMode = false;

    constructor(dataset = {}, key) {
        super(dataset, key);

        const {_openInEditMode} = dataset;
        this.__openInEditMode = _openInEditMode || false;
    }

    getIcon() {
        return CodeBlockIcon;
    }

    clearOpenInEditMode() {
        const self = this.getWritable();
        self.__openInEditMode = false;
    }

    decorate() {
        return (
            <KoenigCardWrapper nodeKey={this.getKey()} wrapperStyle="code-card">
                <CodeBlockNodeComponent
                    code={this.code}
                    language={this.language}
                    nodeKey={this.getKey()}
                />
            </KoenigCardWrapper>
        );
    }
}

export function $createCodeBlockNode(dataset) {
    return new CodeBlockNode(dataset);
}

export function $isCodeBlockNode(node) {
    return node instanceof CodeBlockNode;
}
