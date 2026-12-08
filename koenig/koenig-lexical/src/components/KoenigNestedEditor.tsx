import KoenigNestedEditorPlugin from '../plugins/KoenigNestedEditorPlugin.jsx';
import {BASIC_TRANSFORMERS, KoenigComposableEditor, KoenigNestedComposer, MINIMAL_TRANSFORMERS, RestrictContentPlugin} from '../index.js';
import {EmojiPickerPlugin} from '../plugins/EmojiPickerPlugin.jsx';
import {HEADING} from '@lexical/markdown';
import {HeadingNode} from '@lexical/rich-text';
import {ListItemNode, ListNode} from '@lexical/list';
import {ListPlugin} from '@lexical/react/LexicalListPlugin';

const Placeholder = ({text = 'Type here', className = ''}) => {
    // Note: we use line-clamp-1, instead of truncate because truncate adds 'white-space: nowrap', which often breaks overflows of parents in some cards
    return (
        <div className={`placeholder not-kg-prose pointer-events-none h-0 cursor-text overflow-visible`}>
            <div className={`line-clamp-1 translate-y-[-100%] xs:overflow-visible ${className}`}>{text}</div>
        </div>
    );
};

// Typing "## " at the start of a line makes a heading, in an editor that has
// headings: the text of a call to action. Made on first use, because this
// module loads while the transformers' own module is still loading.
let headingTransformers = null;
function getHeadingTransformers() {
    headingTransformers ??= [HEADING, ...BASIC_TRANSFORMERS];
    return headingTransformers;
}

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
    // and heading shortcuts only where lists and headings can exist.
    // KoenigNestedEditorPlugin, not Lexical, decides when the editor is
    // editable (skipEditableListener).
    const hasLists = initialEditor.hasNodes([ListNode, ListItemNode]);
    const hasHeadings = initialEditor.hasNodes([HeadingNode]);
    const markdownTransformers = customMarkdownTransformers ?? (hasHeadings ? getHeadingTransformers() : (hasLists ? BASIC_TRANSFORMERS : MINIMAL_TRANSFORMERS));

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

                {/* the main editor's list handlers only act on the main editor's lists */}
                {hasLists && <ListPlugin />}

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
