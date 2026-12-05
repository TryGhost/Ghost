import KoenigNestedEditorPlugin from '../plugins/KoenigNestedEditorPlugin.jsx';
import {BASIC_TRANSFORMERS, KoenigComposableEditor, KoenigNestedComposer, MINIMAL_TRANSFORMERS, RestrictContentPlugin} from '../index.js';
import {EmojiPickerPlugin} from '../plugins/EmojiPickerPlugin.jsx';
import {ListItemNode, ListNode} from '@lexical/list';

const Placeholder = ({text = 'Type here', className = ''}) => {
    // Note: we use line-clamp-1, instead of truncate because truncate adds 'white-space: nowrap', which often breaks overflows of parents in some cards
    return (
        <div className={`placeholder not-kg-prose pointer-events-none h-0 cursor-text overflow-visible`}>
            <div className={`line-clamp-1 translate-y-[-100%] xs:overflow-visible ${className}`}>{text}</div>
        </div>
    );
};

const KoenigNestedEditor = ({
    initialEditor,
    initialEditorState,
    initialTheme,
    markdownTransformers: customMarkdownTransformers = null,
    placeholderText = '',
    textClassName = '',
    placeholderClassName = '',
    autoFocus = false,
    focusNext = null,
    singleParagraph = false,
    hasSettingsPanel = false,
    defaultKoenigEnterBehaviour = false,
    hiddenFormats = [],
    useDefaultClasses = true,
    dataTestId,
    children
}) => {
    // The card created this editor with the nodes it allows, so offer the list
    // shortcuts only where lists can exist. KoenigNestedEditorPlugin, not
    // Lexical, decides when the editor is editable (skipEditableListener).
    const markdownTransformers = customMarkdownTransformers ?? (initialEditor.hasNodes([ListNode, ListItemNode]) ? BASIC_TRANSFORMERS : MINIMAL_TRANSFORMERS);

    return (
        <KoenigNestedComposer
            initialEditor={initialEditor}
            initialEditorState={initialEditorState}
            initialTheme={initialTheme}
            skipEditableListener={true}
        >
            <KoenigComposableEditor
                className={textClassName}
                dataTestId={dataTestId}
                hiddenFormats={hiddenFormats}
                inheritStyles={true}
                isDragEnabled={false}
                markdownTransformers={markdownTransformers}
                placeholder={<Placeholder className={placeholderClassName} text={placeholderText} />}
                useDefaultClasses={useDefaultClasses}
            >
                {singleParagraph && <RestrictContentPlugin paragraphs={1} />}

                {children}

                <KoenigNestedEditorPlugin
                    autoFocus={autoFocus}
                    defaultKoenigEnterBehaviour={defaultKoenigEnterBehaviour}
                    focusNext={focusNext}
                    hasSettingsPanel={hasSettingsPanel}
                />

                <EmojiPickerPlugin />

            </KoenigComposableEditor>
        </KoenigNestedComposer>
    );
};

export default KoenigNestedEditor;
