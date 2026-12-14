import { within } from '@testing-library/react';

/** The document inside an iframe a query found, such as Portal's popup or trigger frame. */
export function frameDocument(frame: Element | null): Document {
  if (!(frame instanceof HTMLIFrameElement)) {
    const found = frame ? `<${frame.tagName.toLowerCase()}>` : 'nothing';
    throw new Error(`Expected an iframe, but the query found ${found}`);
  }
  if (!frame.contentDocument) {
    throw new Error('The iframe has no document');
  }
  return frame.contentDocument;
}

/** Testing Library queries bound to everything inside an iframe a query found. */
export function withinFrame(frame: Element | null) {
  return within(frameDocument(frame).documentElement);
}
