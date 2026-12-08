// What reading and writing card-field HTML needs of a DOM
type DomWindow = Pick<typeof globalThis, 'document' | 'DOMParser'>;

// Calls a synchronous function with `window`'s DOM set as the global one.
//
// Lexical's HTML import and export, and kg-clean-basic-html, read `document`
// and `DOMParser` from the global scope. A browser has them; a server gives
// them here for the length of the call, from a jsdom window. This is what
// `withDOM` in @lexical/headless does with happy-dom, which Ghost's workspace
// leaves out.
//
// Nothing asynchronous may run inside `fn`: the globals are put back when it
// returns. Where the globals already exist, as in a browser, they are left
// alone.
export function withDom<T>(window: DomWindow, fn: () => T): T {
  const scope = globalThis as { document?: unknown; DOMParser?: unknown };
  if (scope.document !== undefined) {
    return fn();
  }
  const previousParser = scope.DOMParser;
  scope.document = window.document;
  scope.DOMParser = window.DOMParser;
  try {
    return fn();
  } finally {
    scope.document = undefined;
    scope.DOMParser = previousParser;
    delete scope.document;
    if (previousParser === undefined) {
      delete scope.DOMParser;
    }
  }
}
