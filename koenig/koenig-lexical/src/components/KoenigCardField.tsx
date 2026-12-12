import CardContext from '../context/CardContext';
import KoenigCaptionEditor from './KoenigCaptionEditor';
import KoenigCardFieldSlot, {useIsSlotFieldEmpty} from './KoenigCardFieldSlot';
import KoenigNestedEditor from './KoenigNestedEditor';
import React from 'react';
import {$getNodeByKey} from 'lexical';
import {getCardFieldDefinitions, getCardFieldHiddenFormats, getNestedFieldEditor, getNestedFieldInitialState} from '../utils/card-fields';
import {isEditorEmpty} from '../utils/isEditorEmpty';
import {mergeRegister} from '@lexical/utils';
import {useLexicalComposerContext} from '@lexical/react/LexicalComposerContext';
import type {CardFieldBehaviour, CardFieldDefinition} from '../utils/card-fields';
import type {LexicalEditor, LexicalNode} from 'lexical';

interface KoenigCardFieldProps {
    // The field's name in the card node's `cardFields`
    name: string;
    placeholderText?: string;
    placeholderClassName?: string;
    textClassName?: string;
    dataTestId?: string;
    // The field takes the caret when its card starts being edited
    autoFocus?: boolean;
    // The card has a settings panel, and stays selected while the panel has the focus
    hasSettingsPanel?: boolean;
    // False for a field that is styled by its card alone, without the
    // editor's text styles
    useDefaultClasses?: boolean;
}

interface CardFieldBackendProps extends KoenigCardFieldProps {
    card: LexicalNode;
    definition: CardFieldDefinition;
}

// A field's behaviours, registered on its nested editor. The editor holds
// nothing but the field, so they apply to all of it.
const $everyNode = () => true;
const NestedFieldBehaviours = ({behaviours}: {behaviours: ReadonlyArray<CardFieldBehaviour>}) => {
    const [nestedEditor] = useLexicalComposerContext();
    React.useEffect(() => {
        return mergeRegister(...behaviours.map(behaviour => behaviour(nestedEditor, $everyNode)));
    }, [nestedEditor, behaviours]);
    return null;
};

// A field kept in a nested editor: the card's node made the editor, and
// KoenigNestedEditor runs it as it always has.
const NestedCardField = ({card, definition, name, placeholderText, placeholderClassName, textClassName, dataTestId, autoFocus, hasSettingsPanel, useDefaultClasses}: CardFieldBackendProps) => {
    const [editor] = useLexicalComposerContext();
    const focusNext = typeof definition.enter === 'object' ? getNestedFieldEditor(card, definition.enter.focusField) : null;
    // a card that decides what its field hides reads its own properties
    const hiddenFormats = editor.getEditorState().read(() => getCardFieldHiddenFormats(card, name));

    return (
        <KoenigNestedEditor
            autoFocus={autoFocus}
            dataTestId={dataTestId}
            defaultKoenigEnterBehaviour={definition.enter === 'leaveCard'}
            focusNext={focusNext}
            hasSettingsPanel={hasSettingsPanel}
            hiddenFormats={hiddenFormats}
            initialEditor={getNestedFieldEditor(card, name)}
            initialEditorState={getNestedFieldInitialState(card, name)}
            placeholderClassName={placeholderClassName}
            placeholderText={placeholderText}
            singleParagraph={!!definition.singleParagraph}
            textClassName={textClassName}
            useDefaultClasses={useDefaultClasses}
        >
            {definition.behaviours && <NestedFieldBehaviours behaviours={definition.behaviours} />}
        </KoenigNestedEditor>
    );
};

// A caption kept in a nested editor, which KoenigCaptionEditor runs as it
// always has
const NestedCaptionField = ({card, name, placeholderText}: CardFieldBackendProps) => {
    return (
        <KoenigCaptionEditor
            captionEditor={getNestedFieldEditor(card, name)}
            captionEditorInitialState={getNestedFieldInitialState(card, name)}
            placeholderText={placeholderText}
        />
    );
};

function readNestedFieldEditor(editor: LexicalEditor, nodeKey: string, name: string): LexicalEditor | null {
    return editor.getEditorState().read(() => {
        const card = $getNodeByKey(nodeKey);
        return card === null ? null : getNestedFieldEditor(card, name);
    });
}

// Whether a field of the card being rendered has no content, for a card that
// renders differently around an empty field, as a caption is hidden while it
// is empty and its card isn't selected.
//
// With a nested editor this is read when the card renders, as it always was.
// With a slot it also follows the document, so a caption typed by a
// collaborator shows up on a card nobody here has selected.
export function useIsCardFieldEmpty(name: string): boolean {
    const [editor] = useLexicalComposerContext();
    const {nodeKey} = React.useContext(CardContext);
    const nestedEditor = readNestedFieldEditor(editor, nodeKey, name);
    const isSlotEmpty = useIsSlotFieldEmpty(editor, nodeKey, name, nestedEditor === null);

    return nestedEditor !== null ? isEditorEmpty(nestedEditor) : isSlotEmpty;
}

// One of a card's rich-text fields. The card's node keeps the field's content
// in a nested editor or in a slot (see utils/card-fields.ts), and this renders
// whichever the node has, so a card component is written once for both.
const KoenigCardField = (props: KoenigCardFieldProps) => {
    const [editor] = useLexicalComposerContext();
    const {nodeKey} = React.useContext(CardContext);
    const card = editor.getEditorState().read(() => $getNodeByKey(nodeKey));

    if (card === null) {
        return null;
    }
    const definition = getCardFieldDefinitions(card.constructor)[props.name];
    if (getNestedFieldEditor(card, props.name) === null) {
        return <KoenigCardFieldSlot definition={definition} {...props} />;
    }
    return definition.caption
        ? <NestedCaptionField card={card} definition={definition} {...props} />
        : <NestedCardField card={card} definition={definition} {...props} />;
};

export default KoenigCardField;
