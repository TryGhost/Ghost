import React from 'react';
import {$createCodeBlockNode, $isCodeBlockNode, CodeBlockNode} from '../nodes/CodeBlockNode';
import {$createHorizontalRuleNode, $isHorizontalRuleNode, HorizontalRuleNode} from '../nodes/HorizontalRuleNode';
import {$createNodeSelection, $createParagraphNode, $setSelection} from 'lexical';
import {$getCardFieldOf, getCardFieldMode} from '../utils/card-fields';
import {$isQuoteNode} from '@lexical/rich-text';
import {
    HEADING as LEXICAL_HEADING,
    ORDERED_LIST as LEXICAL_ORDERED_LIST,
    UNORDERED_LIST as LEXICAL_UNORDERED_LIST,
    QUOTE,
    TEXT_FORMAT_TRANSFORMERS,
    TEXT_MATCH_TRANSFORMERS
} from '@lexical/markdown';
import {MarkdownShortcutPlugin as LexicalMarkdownShortcutPlugin} from '@lexical/react/LexicalMarkdownShortcutPlugin';
import {useLexicalComposerContext} from '@lexical/react/LexicalComposerContext';
import type {ElementTransformer} from '@lexical/markdown';

// Typing a heading or list shortcut at the start of a quote turns the quote into
// a heading or a list. From 0.50 Lexical's shortcuts leave a quote alone, so the
// quote isn't lost (facebook/lexical#7407), but in Koenig a quote is a block
// type like a heading or a list. The wrapper swaps the quote for a paragraph and
// lets Lexical's transformer convert that.
function convertsQuotes(transformer: ElementTransformer): ElementTransformer {
    return {
        ...transformer,
        replace: (parentNode, children, match, isImport) => {
            if (isImport || !$isQuoteNode(parentNode)) {
                return transformer.replace(parentNode, children, match, isImport);
            }
            const paragraph = $createParagraphNode();
            parentNode.replace(paragraph, true);
            return transformer.replace(paragraph, children, match, isImport);
        }
    };
}

export const HEADING = convertsQuotes(LEXICAL_HEADING);
export const UNORDERED_LIST = convertsQuotes(LEXICAL_UNORDERED_LIST);
export const ORDERED_LIST = convertsQuotes(LEXICAL_ORDERED_LIST);

export const HR = {
    dependencies: [HorizontalRuleNode],
    export: (node) => {
        return $isHorizontalRuleNode(node) ? '---' : null;
    },
    regExp: /^(---|\*\*\*|___)\s?$/,
    replace: (parentNode, _1, _2, isImport) => {
        const line = $createHorizontalRuleNode();

        // TODO: Get rid of isImport flag
        if (isImport || parentNode.getNextSibling() != null) {
            parentNode.replace(line);
        } else {
            parentNode.insertBefore(line);
        }

        line.selectNext();
    },
    type: 'element'
};

export const CODE_BLOCK = {
    dependencies: [CodeBlockNode],
    export: (node) => {
        if (!$isCodeBlockNode(node)) {
            return null;
        }
        const textContent = node.getTextContent();
        return (
            '```' +
            (node.language || '') +
            (textContent ? '\n' + textContent : '') +
            '\n' +
            '```'
        );
    },
    regExp: /^```(\w{1,10})?\s/,
    replace: (textNode, match, text) => {
        const language = text[1];
        const codeBlockNode = $createCodeBlockNode({language, _openInEditMode: true});
        const replacementNode = textNode.replace(codeBlockNode);

        // select node when replacing so it immediately renders in editing mode
        const replacementSelection = $createNodeSelection();
        replacementSelection.add(replacementNode.getKey());
        $setSelection(replacementSelection);
    },
    type: 'element'
};

// custom text format transformers
export const SUBSCRIPT = {
    format: ['subscript'],
    tag: '~',
    type: 'text-format'
};

export const SUPERSCRIPT = {
    format: ['superscript'],
    tag: '^',
    type: 'text-format'
};

export const ELEMENT_TRANSFORMERS = [
    HEADING,
    QUOTE,
    UNORDERED_LIST,
    ORDERED_LIST,
    HR,
    CODE_BLOCK
];

export const CUSTOM_TEXT_FORMAT_TRANSFORMERS = [
    SUBSCRIPT,
    SUPERSCRIPT
];

export const DEFAULT_TRANSFORMERS = [
    ...ELEMENT_TRANSFORMERS,
    ...TEXT_FORMAT_TRANSFORMERS,
    ...CUSTOM_TEXT_FORMAT_TRANSFORMERS,
    ...TEXT_MATCH_TRANSFORMERS
];

export const MINIMAL_TRANSFORMERS = [
    ...TEXT_FORMAT_TRANSFORMERS,
    ...CUSTOM_TEXT_FORMAT_TRANSFORMERS,
    ...TEXT_MATCH_TRANSFORMERS
];

export const BASIC_TRANSFORMERS = [
    UNORDERED_LIST,
    ORDERED_LIST,
    ...TEXT_FORMAT_TRANSFORMERS,
    ...CUSTOM_TEXT_FORMAT_TRANSFORMERS,
    ...TEXT_MATCH_TRANSFORMERS
];

export const EMAIL_TRANSFORMERS = [
    HEADING,
    QUOTE,
    UNORDERED_LIST,
    ORDERED_LIST,
    HR,
    ...TEXT_FORMAT_TRANSFORMERS,
    ...CUSTOM_TEXT_FORMAT_TRANSFORMERS,
    ...TEXT_MATCH_TRANSFORMERS
];

// A block shortcut typed in a card field kept in a slot applies only when the
// field allows the block it makes: a list in a toggle's content, but no
// heading there. Anywhere else in the field the shortcut stays as typed, as it
// does in a nested editor, which is given only the shortcuts it can use.
function respectsCardFields(transformer) {
    if (transformer.type !== 'element' && transformer.type !== 'multiline-element') {
        return transformer;
    }
    return {
        ...transformer,
        replace: (parentNode, ...rest) => {
            const field = $getCardFieldOf(parentNode);
            if (field !== null && !transformer.dependencies.every(node => field.definition.nodes.includes(node))) {
                return false;
            }
            return transformer.replace(parentNode, ...rest);
        }
    };
}

export default function MarkdownShortcutPlugin({transformers = DEFAULT_TRANSFORMERS} = {}) {
    const [editor] = useLexicalComposerContext();
    // only an editor that keeps card fields in slots has fields to look for
    const editorTransformers = React.useMemo(() => {
        return getCardFieldMode(editor) === 'slots' ? transformers.map(respectsCardFields) : transformers;
    }, [editor, transformers]);

    return LexicalMarkdownShortcutPlugin({transformers: editorTransformers});
}
