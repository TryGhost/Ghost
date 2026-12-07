/**
 * Public surface of the editor domain, consumed by the admin shell
 * (clients/admin/src/routes.tsx and the editor gate) and by the screens that open
 * the editor. Everything else in this domain is internal.
 */

import { type KoenigRelease, preloadKoenig } from '@/settings/components/koenig-loader';

export { useLoadedKoenigRelease } from '@/settings/components/koenig-loader';

export { editorReturnState } from './editor-return';
export { EditorLoading } from './editor-loading';

// Lazy entries, not component re-exports: the shell mounts these behind
// `lazy()`, so a static re-export would pull the chunk into the shell bundle.
export const lazyEditorScreen = () => import('./editor-screen');
export const lazyRestoreScreen = () => import('./restore/restore-screen');

/** Fetches the editor screen and Koenig ahead of the first open. */
export function preloadEditor(release: KoenigRelease): void {
  // A failure is left for the editor's own load to surface.
  lazyEditorScreen().catch(() => undefined);
  preloadKoenig(release).catch(() => undefined);
}
