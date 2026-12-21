import { locators, type Locator } from 'vitest/browser';

declare module 'vitest/browser' {
  interface LocatorSelectors {
    /**
     * The outermost Lexical editor root inside this locator. Lexical drops the
     * textbox role while an editor is read-only, so role queries can't find a
     * locked editor; its root marker stays.
     */
    getByLexicalRoot(): Locator;
  }
}

locators.extend({
  getByLexicalRoot() {
    return 'css=[data-lexical-editor="true"] >> nth=0';
  },
});
