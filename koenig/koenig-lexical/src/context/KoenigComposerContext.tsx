import React from 'react';
import type {Doc} from 'yjs';
import type {DragDropHandler} from '../utils/draggable/DragDropHandler';
import type {VisibilitySetting} from '../utils/visibility';

export interface FileTypeConfig {
    mimeTypes: string[];
    extensions?: string[];
    [key: string]: unknown;
}

export interface FileUploadResultItem {
    url: string;
    fileName?: string;
    [key: string]: unknown;
}

export interface UploadError {
    message: string;
}

export interface FileUploadResult {
    isLoading: boolean;
    upload: (files: File[] | FileList, options?: Record<string, unknown>) => Promise<FileUploadResultItem[] | null>;
    progress: number;
    errors: UploadError[];
    filesNumber: number;
    [key: string]: unknown;
}

export interface FileUploader {
    useFileUpload: (type: string) => FileUploadResult;
    fileTypes: Record<string, FileTypeConfig>;
    [key: string]: unknown;
}

export interface PinturaConfig {
    jsUrl?: string;
    cssUrl?: string;
}

export interface EmbedResponse {
    url?: string;
    title?: string;
    description?: string;
    icon?: string;
    thumbnail?: string;
    author?: string;
    publisher?: string;
    type?: string;
    html?: string;
    metadata?: Record<string, unknown>;
    [key: string]: unknown;
}

export interface Snippet {
    name: string;
    value: string;
}

export interface FetchEmbedOptions {
    type?: string;
    [key: string]: unknown;
}

export type PostVisibility = 'public' | 'members' | 'paid' | 'tiers';

// `visibility` is required: the host resolves it against the site default
// before handing the config over, so cards never have to guess at access
export interface CardConfigPost {
    displayName?: 'post' | 'page';
    isPage?: boolean;
    showTitleAndFeatureImage?: boolean;
    visibility: PostVisibility;
}

// no index signature: a new flag must be declared here before a card can read it
export interface CardConfigFeature {
    transistor?: boolean;
    paywallImprovements?: boolean;
}

export interface LinkSearchItem {
    title: string;
    url: string;
    Icon?: React.ComponentType;
    metaText?: string;
    MetaIcon?: React.ComponentType;
    metaIconTitle?: string;
}

export interface LinkSearchGroup {
    label: string;
    items: LinkSearchItem[];
}

export interface CardConfig {
    createSnippet?: (snippet: Snippet) => void;
    deleteSnippet?: (snippet: {name: string}) => void;
    // directory serving the embed renderer on a separate origin; embeds preview in the editor's origin when unset
    embedPreviewUrl?: string;
    fetchEmbed?: (url: string, options: FetchEmbedOptions) => Promise<EmbedResponse>;
    fetchLabels?: () => Promise<string[]>;
    fetchAutocompleteLinks?: () => Promise<{value: string; label: string}[]>;
    // resolves to undefined when the search was cancelled
    searchLinks?: (term?: string) => Promise<LinkSearchGroup[] | undefined>;
    siteUrl?: string;
    klipy?: {apiKey: string; contentFilter?: string} | null;
    unsplash?: unknown;
    pinturaConfig?: PinturaConfig | null;
    renderLabels?: boolean;
    image?: {allowedWidths?: string[]};
    feature?: CardConfigFeature;
    post?: CardConfigPost;
    snippets?: Snippet[];
    stripeEnabled?: boolean;
    // 'none' hides card visibility settings
    visibilitySettings?: VisibilitySetting;
    // card types whose visibility the backend can honour; every card when unset
    visibilityCardTypes?: string[];
    [key: string]: unknown;
}

export interface KoenigComposerContextType {
    fileUploader: FileUploader;
    // mutable: KoenigComposableEditor and WordCountPlugin assign to `.current`
    editorContainerRef: React.MutableRefObject<HTMLElement | null>;
    cardConfig: CardConfig;
    darkMode: boolean;
    enableMultiplayer: boolean;
    isTKEnabled?: boolean;
    multiplayerEndpoint?: string;
    multiplayerDocId?: string;
    multiplayerUsername?: string;
    // makes the provider for one collaborative document: a y-websocket one,
    // or the host's own when it passes `multiplayerProviderFactory`
    createMultiplayerProvider: (id: string, yjsDocMap: Map<string, Doc>) => unknown;
    onWordCountChangeRef: React.MutableRefObject<((counts: unknown) => void) | null>;
    onSelectionWordCountChangeRef: React.MutableRefObject<((count: number | null) => void) | null>;
    // keyed by editor key; SelectionWordCountPlugin instances share it across nested editors
    selectionWordCountsRef: React.MutableRefObject<Map<string, number | null>>;
    lastEmittedSelectionWordCountRef: React.MutableRefObject<number | null | undefined>;
    onError?: (error: Error) => void;
    dragDropHandler?: DragDropHandler;
    [key: string]: unknown;
}

export const defaultFileUploader: FileUploader = {
    fileTypes: {},
    useFileUpload() {
        console.error('<KoenigComposer> requires a `fileUploader` prop object to be passed containing a `useFileUpload` custom hook');
        return {
            isLoading: false,
            async upload() {
                return null;
            },
            progress: 0,
            errors: [],
            filesNumber: 0
        };
    }
};

// exported so stories and tests can render cards against a partial context,
// e.g. value={{...defaultKoenigComposerContext, cardConfig}}
export const defaultKoenigComposerContext: KoenigComposerContextType = {
    fileUploader: defaultFileUploader,
    editorContainerRef: {current: null},
    cardConfig: {},
    darkMode: false,
    enableMultiplayer: false,
    createMultiplayerProvider() {
        throw new Error('KoenigComposerContext createMultiplayerProvider was called outside KoenigComposer');
    },
    onWordCountChangeRef: {current: null},
    onSelectionWordCountChangeRef: {current: null},
    selectionWordCountsRef: {current: new Map()},
    lastEmittedSelectionWordCountRef: {current: undefined}
};

const KoenigComposerContext = React.createContext<KoenigComposerContextType>(defaultKoenigComposerContext);

export default KoenigComposerContext;
