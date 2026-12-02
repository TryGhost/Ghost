// the range selection the e2e tests wait on; null when nothing is selected
interface KoenigTestSelection {
    anchor: {offset: number};
    focus: {offset: number};
    isCollapsed(): boolean;
}

interface KoenigTestEditor {
    blur(): void;
    focus(): void;
    isEditable(): boolean;
    setEditable(editable: boolean): void;
    setEditorState(state: unknown): void;
    getEditorState(): {toJSON(): unknown; _selection: KoenigTestSelection | null};
    parseEditorState(state: unknown): unknown;
    update(fn: () => void): void;
    dispatchCommand(command: unknown, payload: unknown): void;
}

declare interface Window {
    lexicalEditor: KoenigTestEditor;
    originalEditorState: unknown;
    navigate: (path: string) => void;
    // set by bookmark-loading.test.ts's stubbed fetchEmbed
    finishBookmarkRequest: () => void;
    failBookmarkRequest: () => void;
    // set by read-only.test.ts to record the keys that reach the window
    _seenKeys: string[];
}

declare module 'fs-extra' {
    import fs from 'fs';
    export = fs;
}
