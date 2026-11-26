// Email previews: html that runs no script, as in an email client. The frame people see is
// sandboxed without `allow-scripts` or `allow-same-origin`, so the email, and any page it takes the
// frame to, runs no script and has an opaque origin: the sandbox, not the markup, keeps it inert.
// Popups it opens aren't sandboxed, so a link opened in a new tab works as on the web.
export const INERT_FRAME_SANDBOX = 'allow-popups allow-popups-to-escape-sandbox';

// Admin can't read into an opaque frame, so a hidden twin of it, which runs no script either, lays
// the same email out for Admin to measure. It takes no input either.
export const MEASURING_FRAME_SANDBOX = 'allow-same-origin';

/**
 * The email's html, set up for a preview: its links open in a new tab, as from an email client,
 * and a refresh can't take the frame elsewhere. Neither is what keeps the preview inert, which is
 * the sandbox; they keep it working as people expect.
 */
export function prepareInertDocument(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');

  doc.querySelectorAll('meta[http-equiv]').forEach((meta) => {
    if (meta.getAttribute('http-equiv')?.toLowerCase() === 'refresh') {
      meta.remove();
    }
  });
  // A declarative shadow root would render markup that the link handling below doesn't reach.
  // As a plain template, it renders nothing.
  stripShadowRoots(doc);
  // Links of every kind, including SVG's, which may use xlink:href
  doc.querySelectorAll('a, area').forEach((link) => {
    if (link.hasAttribute('href') || link.hasAttributeNS('http://www.w3.org/1999/xlink', 'href')) {
      link.setAttribute('target', '_blank');
      link.setAttribute('rel', 'noopener noreferrer');
    }
  });
  // First in the head, so its target applies over any of the email's own
  const base = doc.createElement('base');
  base.target = '_blank';
  doc.head.prepend(base);

  return doctypeOf(doc) + doc.documentElement.outerHTML;
}

function stripShadowRoots(root: ParentNode): void {
  root.querySelectorAll('template').forEach((template) => {
    template.removeAttribute('shadowrootmode');
    template.removeAttribute('shadowroot');
    stripShadowRoots(template.content);
  });
}

/** The doctype of the email as it was parsed, or the standard one for an email without one. */
function doctypeOf(doc: Document): string {
  return doc.doctype ? new XMLSerializer().serializeToString(doc.doctype) : '<!doctype html>';
}

/**
 * The height a document lays out to, and at least its viewport's. Hidden overflow on the root only
 * drops the scrollbar; on the body too, it would stop margins collapsing through it.
 */
export function documentHeight(doc: Document): number {
  doc.documentElement.style.overflowY = 'hidden';
  return Math.max(
    doc.documentElement.scrollHeight || 0,
    doc.body.scrollHeight || 0,
    doc.documentElement.offsetHeight || 0,
    doc.body.offsetHeight || 0,
  );
}
