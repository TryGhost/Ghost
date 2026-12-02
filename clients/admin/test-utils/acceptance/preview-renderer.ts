// eslint-disable-next-line no-relative-import-paths/no-relative-import-paths -- the renderer is outside this package
import renderer from '../../../../koenig/koenig-lexical/public/embed-renderer/v2.html?raw';
import { fakeFrameOrigin } from './frames';

/** Where specs serve the embed renderer that previews render site pages through. */
export const PREVIEW_RENDERER_ORIGIN = 'https://renderer.example';

/**
 * Serves Koenig's embed renderer at `PREVIEW_RENDERER_ORIGIN`, as a renderer host would. Returns the
 * config fields that point Admin at it, for `renderAdminApp`'s `config`: without a renderer,
 * previews show an error instead of the page.
 */
export async function servePreviewRenderer(): Promise<{
  security: { embedPreviewUrl: string };
}> {
  await fakeFrameOrigin(PREVIEW_RENDERER_ORIGIN, renderer);
  return { security: { embedPreviewUrl: `${PREVIEW_RENDERER_ORIGIN}/` } };
}
