import CardContext from '../context/CardContext.jsx';
import React, {useContext} from 'react';
import {BLUR_COMMAND, COMMAND_PRIORITY_HIGH, COMMAND_PRIORITY_LOW, FOCUS_COMMAND, KEY_ARROW_DOWN_COMMAND, KEY_ARROW_UP_COMMAND, KEY_DOWN_COMMAND, KEY_ENTER_COMMAND, isHTMLElement} from 'lexical';
import {EmojiPickerPlugin} from '../plugins/EmojiPickerPlugin.jsx';
import {KoenigComposableEditor, KoenigNestedComposer, MINIMAL_TRANSFORMERS, RestrictContentPlugin} from '../index.js';
import {mergeRegister} from '@lexical/utils';
import {useLexicalComposerContext} from '@lexical/react/LexicalComposerContext';

const Placeholder = ({text = 'Type here'}) => {
    return (
        <div className="pointer-events-none absolute left-0 top-0 !m-0 min-w-full cursor-text font-sans text-sm font-normal leading-[24px] tracking-wide text-grey-500 dark:text-grey-800">
            {text}
        </div>
    );
};

function CaptionPlugin({parentEditor}) {
    const [editor] = useLexicalComposerContext();
    const {setCaptionHasFocus, captionHasFocus, nodeKey, isSelected} = useContext(CardContext);

    // Typing while the card is selected types into the caption. This runs in
    // the main editor before Lexical, which from 0.54 types into a new paragraph
    // after a selected card. Moving focus during keydown sends the key's text to
    // the caption.
    React.useEffect(() => {
        return parentEditor.registerCommand(
            KEY_DOWN_COMMAND,
            (event, dispatchingEditor) => {
                // key presses in card editors, this caption's included, reach the main editor too
                if (dispatchingEditor !== parentEditor || !isSelected || captionHasFocus) {
                    return false;
                }

                if (isHTMLElement(event.target) && event.target.matches('input, textarea')) {
                    return false;
                }

                // only printable keys
                if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) {
                    return false;
                }

                editor.focus();
                return true;
            },
            COMMAND_PRIORITY_HIGH
        );
    }, [editor, parentEditor, captionHasFocus, isSelected]);

    // handle focus/blur and enter key commands
    React.useEffect(
        () => {
            return mergeRegister(
                editor.registerCommand(
                    FOCUS_COMMAND,
                    () => {
                        setCaptionHasFocus(true);
                        return false;
                    },
                    COMMAND_PRIORITY_LOW
                ),
                editor.registerCommand(
                    BLUR_COMMAND,
                    () => {
                        setCaptionHasFocus(false);
                        return false;
                    },
                    COMMAND_PRIORITY_LOW
                ),
                editor.registerCommand(
                    KEY_ENTER_COMMAND,
                    (event) => {
                        // Lexical dispatches Enter without an event when an IME composition ends in a newline
                        if (!event) {
                            return false;
                        }

                        // allow shift+enter to create a line break
                        if (event.shiftKey) {
                            return false;
                        }

                        // otherwise, let the parent editor handle the enter key
                        // - with ctrl/cmd+enter toggles edit mode
                        // - or creates paragraph after card and moves cursor
                        event._fromNested = true;
                        editor._parentEditor.dispatchCommand(KEY_ENTER_COMMAND, event);

                        // prevent normal/KoenigBehaviourPlugin enter key behaviour
                        return true;
                    },
                    COMMAND_PRIORITY_LOW
                ),
                editor.registerCommand(
                    KEY_ARROW_DOWN_COMMAND,
                    (event) => {
                        // handle moving focus at the parent editor level (select next card)
                        event._fromCaptionEditor = true;
                        editor._parentEditor.dispatchCommand(KEY_ARROW_DOWN_COMMAND, event);
                        return true;
                    },
                    COMMAND_PRIORITY_HIGH
                ),
                editor.registerCommand(
                    KEY_ARROW_UP_COMMAND,
                    (event) => {
                        // handle moving focus at the parent editor level (select next card)
                        event._fromCaptionEditor = true;
                        editor._parentEditor.dispatchCommand(KEY_ARROW_UP_COMMAND, event);
                        return true;
                    },
                    COMMAND_PRIORITY_HIGH
                )
            );
        },
        [editor, setCaptionHasFocus, parentEditor, nodeKey]
    );

    return null;
}

const KoenigCaptionEditor = ({paragraphs = 1, captionEditor, captionEditorInitialState, placeholderText, className = 'koenig-lexical-caption'}) => {
    const [parentEditor] = useLexicalComposerContext();
    return (
        <KoenigNestedComposer
            initialEditor={captionEditor}
            initialEditorState={captionEditorInitialState}
        >
            <KoenigComposableEditor
                className={className}
                markdownTransformers={MINIMAL_TRANSFORMERS}
                placeholder={<Placeholder text={placeholderText} />}
            >
                <CaptionPlugin parentEditor={parentEditor} />
                <RestrictContentPlugin paragraphs={paragraphs} />
                <EmojiPickerPlugin />
            </KoenigComposableEditor>
        </KoenigNestedComposer>
    );
};

export default KoenigCaptionEditor;
