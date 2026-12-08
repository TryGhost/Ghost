/* Components */
import DesignSandbox from './components/DesignSandbox';
import EmailEditor, {EMAIL_EDITOR_CARD_CONFIG, getEmailEditorCardConfig} from './components/EmailEditor';
import KoenigCardWrapper from './components/KoenigCardWrapper';
import KoenigComposableEditor from './components/KoenigComposableEditor';
import KoenigComposer from './components/KoenigComposer';
import KoenigEditor from './components/KoenigEditor';
import KoenigNestedComposer from './components/KoenigNestedComposer';

/* Plugins */
import AllDefaultPlugins from './plugins/AllDefaultPlugins';
import AudioPlugin from './plugins/AudioPlugin';
import BookmarkPlugin from './plugins/BookmarkPlugin';
import ButtonPlugin from './plugins/ButtonPlugin';
import CallToActionPlugin from './plugins/CallToActionPlugin';
import CalloutPlugin from './plugins/CalloutPlugin';
import CardMenuPlugin from './plugins/CardMenuPlugin';
import DragDropPastePlugin from './plugins/DragDropPastePlugin';
import DragDropReorderPlugin from './plugins/DragDropReorderPlugin';
import EmEnDashPlugin from './plugins/EmEnDashPlugin';
import EmailCtaPlugin from './plugins/EmailCtaPlugin';
import EmbedPlugin from './plugins/EmbedPlugin';
import EmojiPickerPlugin from './plugins/EmojiPickerPlugin';
import ExternalControlPlugin from './plugins/ExternalControlPlugin';
import FilePlugin from './plugins/FilePlugin';
import FloatingToolbarPlugin from './plugins/FloatingToolbarPlugin';
import GalleryPlugin from './plugins/GalleryPlugin';
import HeaderPlugin from './plugins/HeaderPlugin';
import HorizontalRulePlugin from './plugins/HorizontalRulePlugin';
import HtmlOutputPlugin from './plugins/HtmlOutputPlugin';
import HtmlPlugin from './plugins/HtmlPlugin';
import ImagePlugin from './plugins/ImagePlugin';
import KoenigBehaviourPlugin from './plugins/KoenigBehaviourPlugin';
import KoenigSelectorPlugin from './plugins/KoenigSelectorPlugin';
import KoenigSnippetPlugin from './plugins/KoenigSnippetPlugin';
import MarkdownPlugin from './plugins/MarkdownPlugin';
import MarkdownShortcutPlugin from './plugins/MarkdownShortcutPlugin';
import PlusCardMenuPlugin from './plugins/PlusCardMenuPlugin';
import ProductPlugin from './plugins/ProductPlugin';
import ReplacementStringsPlugin from './plugins/ReplacementStringsPlugin';
import RestrictContentPlugin from './plugins/RestrictContentPlugin';
import SelectionWordCountPlugin from './plugins/SelectionWordCountPlugin';
import SignupPlugin from './plugins/SignupPlugin';
import SlashCardMenuPlugin from './plugins/SlashCardMenuPlugin';
import TKCountPlugin from './plugins/TKCountPlugin';
import TogglePlugin from './plugins/TogglePlugin';
import TransistorPlugin from './plugins/TransistorPlugin';
import VideoPlugin from './plugins/VideoPlugin';
import WordCountPlugin from './plugins/WordCountPlugin';
import {ListPlugin} from '@lexical/react/LexicalListPlugin';

/* Nodes */
import BASIC_NODES from './nodes/BasicNodes';
import DEFAULT_NODES from './nodes/DefaultNodes';
import EMAIL_EDITOR_NODES from './nodes/EmailEditorNodes';
import EMAIL_NODES from './nodes/EmailNodes';
import MINIMAL_NODES from './nodes/MinimalNodes';

/* Transformers */
import {
    BASIC_TRANSFORMERS,
    CODE_BLOCK as CODE_BLOCK_TRANSFORMER,
    DEFAULT_TRANSFORMERS,
    ELEMENT_TRANSFORMERS,
    EMAIL_TRANSFORMERS,
    HR as HR_TRANSFORMER,
    MINIMAL_TRANSFORMERS
} from './plugins/MarkdownShortcutPlugin';

/* Exports ------------------------------------------------------------------ */

export * from './utils';

// The layout of the shared document this editor reads and writes when people
// edit together. A host sends it to its server, which keeps editors with
// different layouts apart.
export {COLLABORATION_FORMAT} from '@tryghost/kg-card-fields';

export {
    DesignSandbox,
    EmailEditor,
    KoenigComposableEditor,
    KoenigComposer,
    KoenigEditor,
    KoenigNestedComposer,
    KoenigCardWrapper,

    AllDefaultPlugins,

    AudioPlugin,
    BookmarkPlugin,
    ButtonPlugin,
    CalloutPlugin,
    CallToActionPlugin,
    CardMenuPlugin,
    DragDropPastePlugin,
    DragDropReorderPlugin,
    EmailCtaPlugin,
    EmbedPlugin,
    EmEnDashPlugin,
    EmojiPickerPlugin,
    ExternalControlPlugin,
    FilePlugin,
    FloatingToolbarPlugin,
    GalleryPlugin,
    HeaderPlugin,
    HorizontalRulePlugin,
    HtmlOutputPlugin,
    HtmlPlugin,
    ImagePlugin,
    KoenigBehaviourPlugin,
    KoenigSelectorPlugin,
    KoenigSnippetPlugin,
    ListPlugin,
    MarkdownPlugin,
    MarkdownShortcutPlugin,
    PlusCardMenuPlugin,
    ProductPlugin,
    ReplacementStringsPlugin,
    RestrictContentPlugin,
    SelectionWordCountPlugin,
    SignupPlugin,
    SlashCardMenuPlugin,
    TKCountPlugin,
    TogglePlugin,
    TransistorPlugin,
    VideoPlugin,
    WordCountPlugin,

    DEFAULT_NODES,
    BASIC_NODES,
    EMAIL_EDITOR_NODES,
    EMAIL_NODES,
    MINIMAL_NODES,

    EMAIL_EDITOR_CARD_CONFIG,

    ELEMENT_TRANSFORMERS,
    HR_TRANSFORMER,
    CODE_BLOCK_TRANSFORMER,

    DEFAULT_TRANSFORMERS,
    BASIC_TRANSFORMERS,
    EMAIL_TRANSFORMERS,
    MINIMAL_TRANSFORMERS,

    getEmailEditorCardConfig
};

// eslint-disable-next-line no-undef
export const version = __APP_VERSION__ ? __APP_VERSION__ : 'development';
