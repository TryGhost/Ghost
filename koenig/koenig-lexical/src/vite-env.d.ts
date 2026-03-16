/// <reference types="vite/client" />
/// <reference types="vite-plugin-svgr/client" />

declare const process: {
    cwd: () => string;
    env: Record<string, string | undefined>;
    platform: string;
    exitCode?: number;
};

interface ImportMetaEnv {
    readonly VITE_TEST?: string;
}

declare const __APP_VERSION__: string;

interface PinturaEditorInstance {
    on(event: 'process', callback: (result: {dest: File}) => void): void;
    on(event: 'loaderror', callback: () => void): void;
}

interface Window {
    plausible?: {
        (eventName: string, options: {props: Record<string, unknown>}): void;
        q?: unknown[][];
    };
    posthog?: {
        capture: (eventName: string, props: Record<string, unknown>) => void;
    };
    pintura?: {
        openDefaultEditor: (options: Record<string, unknown>) => PinturaEditorInstance;
    };
    EyeDropper?: new () => {
        open: () => Promise<{sRGBHex: string}>;
    };
}

declare module '@tryghost/kg-simplemde';
declare module '@tryghost/helpers' {
    export const utils: {
        countWords(text: string): number;
    };
}
declare module 'pluralize';
declare module 'react-slider';
declare module 'react-highlight';
