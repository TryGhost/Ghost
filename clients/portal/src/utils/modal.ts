// Helpers that make the Portal popup behave as a modal dialog for the page it opens over.

const SKIPPED_TAGS = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'TEMPLATE', 'NOSCRIPT']);

/**
 * Marks every element of the page outside `element` as inert, so keyboard and assistive
 * technology users cannot reach the page behind the popup while it is open.
 * Returns a function that undoes only what this call changed.
 */
export function makeOutsideInert(element: Element | null): () => void {
  const changed: Element[] = [];
  let node = element;
  while (node?.parentElement) {
    for (const sibling of Array.from(node.parentElement.children)) {
      if (
        sibling !== node &&
        !SKIPPED_TAGS.has(sibling.tagName) &&
        !sibling.hasAttribute('inert')
      ) {
        sibling.setAttribute('inert', '');
        changed.push(sibling);
      }
    }
    if (node.parentElement === node.ownerDocument.body) {
      break;
    }
    node = node.parentElement;
  }
  return () => {
    for (const el of changed) {
      el.removeAttribute('inert');
    }
  };
}

/**
 * Remembers which element has focus, looking inside a focused same-origin frame such as the
 * Portal trigger button, and returns a function that puts focus back on it.
 */
export function rememberFocus(doc: Document = document): () => void {
  const outer = doc.activeElement;
  let inner: Element | null = null;
  if (outer instanceof HTMLIFrameElement) {
    try {
      inner = outer.contentDocument?.activeElement ?? null;
    } catch {
      inner = null;
    }
  }
  return () => {
    if (!(outer instanceof HTMLElement) || outer === doc.body || !outer.isConnected) {
      return;
    }
    outer.focus({ preventScroll: true });
    // The inner element belongs to the frame's own window, so `instanceof HTMLElement` is false.
    if (inner?.isConnected && inner !== inner.ownerDocument.body && 'focus' in inner) {
      (inner as HTMLElement).focus({ preventScroll: true });
    }
  };
}
