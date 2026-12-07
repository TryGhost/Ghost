// Site pages are previewed in a sandboxed frame on the renderer's origin, separate from Admin.
// The renderer is Koenig's embed renderer (koenig/koenig-lexical/public/embed-renderer/),
// version 2, at `security.embedPreviewUrl`. Without one that can be used, there's no preview.

// Speaks the embed renderer's protocol, version 2, with `sizing: false`: a render repeats the
// token from the renderer's ready message, which only its parent, Admin's host document, hears.
export const RENDERER_VERSION = 2;
export const RENDERER_READY_MESSAGE = 'kg-embed-ready';
export const RENDERER_RENDER_MESSAGE = 'kg-embed-render';

// The renderer's origin holds no data of Ghost's, so the frame has allow-same-origin, which
// keeps embedded players (YouTube, Vimeo, etc.) on their own origins. Renderer frames in one tab
// share that origin.
export const RENDERER_SANDBOX =
  'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-presentation';

// A preview that doesn't take the pointer opens nothing either. The page can undo the helper's
// pointer handling, but not its frame's sandbox.
export const STILL_RENDERER_SANDBOX = 'allow-scripts allow-same-origin allow-presentation';

// How long the renderer gets to answer before the preview shows an error, as for the editor's
// embed cards
export const RENDERER_TIMEOUT = 10_000;

// The hosts the renderer lets an http page frame it from (its `frame-ancestors`)
const LOCAL_HOSTNAME = /^(?:localhost|.+\.localhost|127\.0\.0\.1)$/;

/**
 * The renderer's page, or null when it can't be used: not http(s), on Admin's or the site's own
 * hostname, or http under an https Admin, which the browser would block as mixed content. An http
 * Admin off this machine can't frame the renderer at all, so it doesn't wait for it to fail.
 */
export function getRendererUrl(
  previewUrl: string | undefined,
  adminOrigin: string,
  siteUrl: string,
): URL | null {
  if (!previewUrl) {
    return null;
  }

  let base: URL;
  let admin: URL;
  let site: URL;
  try {
    base = new URL(previewUrl);
    admin = new URL(adminOrigin);
    site = new URL(siteUrl);
  } catch {
    return null;
  }

  if (
    !['https:', 'http:'].includes(base.protocol) ||
    base.hostname === admin.hostname ||
    base.hostname === site.hostname ||
    (base.protocol === 'http:' && admin.protocol === 'https:') ||
    (admin.protocol === 'http:' && !LOCAL_HOSTNAME.test(admin.hostname))
  ) {
    return null;
  }

  if (!base.pathname.endsWith('/')) {
    base.pathname = `${base.pathname}/`;
  }

  return new URL(`v${RENDERER_VERSION}.html`, base);
}
