import type React from 'react';
import { useBrowseConfig } from '@tryghost/admin-x-framework/api/config';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import { fetchKoenigLexical, type KoenigRelease } from '@/utils/fetch-koenig-lexical';

export type { KoenigRelease } from '@/utils/fetch-koenig-lexical';

type KoenigComponent = React.ComponentType<Record<string, unknown>>;

// Minimal surface of the untyped @tryghost/koenig-lexical bundle used by the admin editors
export type KoenigLexicalModule = {
  version: string;
  KoenigComposer: KoenigComponent;
  KoenigComposableEditor: KoenigComponent;
  KoenigEditor: KoenigComponent;
  EmojiPickerPlugin: KoenigComponent;
  HtmlOutputPlugin: KoenigComponent;
  WordCountPlugin: KoenigComponent;
  SelectionWordCountPlugin: KoenigComponent;
  TKCountPlugin: KoenigComponent;
  EmailEditor: KoenigComponent;
  DEFAULT_NODES: unknown;
  BASIC_NODES: unknown;
  MINIMAL_NODES: unknown;
  EMAIL_NODES: unknown;
  EMAIL_EDITOR_NODES: unknown;
  DEFAULT_TRANSFORMERS: unknown;
  BASIC_TRANSFORMERS: unknown;
  MINIMAL_TRANSFORMERS: unknown;
  EMAIL_TRANSFORMERS: unknown;
};

export type KoenigInstance = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [key: string]: any;
  editorInstance: {
    getRootElement: () => HTMLElement | null;
  };
  focusEditor: (options?: { position?: 'top' | 'bottom' }) => void;
  editorIsEmpty: () => boolean;
  insertParagraphAtTop: (options?: { focus?: boolean }) => void;
  insertParagraphAtBottom: () => void;
  insertFiles: (files: File[]) => void;
  lastNodeIsDecorator: () => boolean;
};

export type EditorResource = {
  read: () => KoenigLexicalModule;
};

// One module-level load per release shared by every mount. Reading a failed load evicts
// it, so the next mount retries instead of replaying a stale error; the erroring render
// still throws.
const cached: Partial<Record<KoenigRelease, EditorResource>> = {};
let loadedVersion: string | undefined;

const fetchKoenig = async (release: KoenigRelease): Promise<KoenigLexicalModule> => {
  const koenig = (await fetchKoenigLexical(release)) as KoenigLexicalModule;
  // Both copies carry the version main last published, so error reports mark the legacy one
  loadedVersion = release === 'legacy' ? `${koenig.version}+legacy` : koenig.version;
  return koenig;
};

const createKoenigResource = (release: KoenigRelease): EditorResource => {
  let status: 'pending' | 'success' | 'error' = 'pending';
  let response: KoenigLexicalModule | undefined;
  let error: unknown;

  const suspender = fetchKoenig(release).then(
    (res) => {
      status = 'success';
      response = res;
    },
    (err: unknown) => {
      status = 'error';
      error = err;
    },
  );

  const read = (): KoenigLexicalModule => {
    switch (status) {
      case 'pending':
        // React Suspense protocol: throwing the pending promise suspends the tree
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        throw suspender;
      case 'error':
        if (cached[release] === resource) {
          delete cached[release];
        }
        throw error instanceof Error ? error : new Error(String(error));
      default:
        return response!;
    }
  };

  const resource: EditorResource = { read };
  return resource;
};

export const loadKoenig = function (release: KoenigRelease): EditorResource {
  cached[release] ??= createKoenigResource(release);
  return cached[release];
};

/** Loads Koenig ahead of any editor. Only a successful load is shared; a failed one is left to the editor's own load to report. */
export async function preloadKoenig(release: KoenigRelease): Promise<void> {
  const koenig = await fetchKoenig(release);
  cached[release] ??= { read: () => koenig };
}

/** The version of the Koenig module the loader resolved, for error reports; undefined until one has. */
export function loadedKoenigVersion(): string | undefined {
  return loadedVersion;
}

// Swapping Koenig under an open editor remounts it from the post as loaded, losing edits,
// so the first release a page picks stays until it reloads.
let pickedRelease: KoenigRelease | undefined;

const pickRelease = (upgraded: boolean): KoenigRelease => {
  pickedRelease ??= upgraded ? 'current' : 'legacy';
  return pickedRelease;
};

/**
 * The Koenig build the `lexicalUpgrade` flag picks for this page load; undefined until the
 * config has loaded. A config that fails to load leaves the flag off.
 */
export function useLoadedKoenigRelease(): KoenigRelease | undefined {
  const { data: config, isError } = useBrowseConfig({ refetchOnMount: false });
  const upgraded = useFeatureFlag('lexicalUpgrade');
  return config || isError ? pickRelease(upgraded) : undefined;
}

/** The Koenig build an editor mounts. Editors render once the config has loaded. */
export function useKoenigRelease(): KoenigRelease {
  return useLoadedKoenigRelease() ?? 'legacy';
}
