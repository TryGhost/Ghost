import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type Box,
  cardCorners,
  clippingAncestors,
  measureCard,
  overlayClipPath,
  overlaySafeArea,
} from './overlay-geometry';

const all = (r: number) => ({ topLeft: r, topRight: r, bottomRight: r, bottomLeft: r });

const safeArea = { top: 44, right: 8, bottom: 65, left: 90 };

describe('overlayClipPath', () => {
  it('shows the safe area, with the card’s rounded corners', () => {
    expect(overlayClipPath(safeArea, all(12))).toBe(
      'inset(44px 8px 65px 90px round 12px 12px 12px 12px)',
    );
    expect(overlayClipPath(safeArea, all(0))).toBe('inset(44px 8px 65px 90px)');
  });

  it('rounds only the corners that are the card’s', () => {
    const corners = { topLeft: 0, topRight: 12, bottomRight: 0, bottomLeft: 0 };
    expect(overlayClipPath(safeArea, corners)).toBe(
      'inset(44px 8px 65px 90px round 0px 12px 0px 0px)',
    );
  });
});

describe('cardCorners', () => {
  const view = { width: 1280, height: 800 };

  it('rounds the corners where the safe area meets the card’s, to within a pixel', () => {
    const card = { top: 44, right: 1272, bottom: 736, left: 0, radius: 12 };
    expect(cardCorners({ top: 44, right: 8, bottom: 65, left: 90 }, view, card)).toEqual({
      topLeft: 0,
      topRight: 12,
      bottomRight: 12,
      bottomLeft: 0,
    });
  });

  it('rounds no corner where only one of its edges is the card’s', () => {
    const card = { top: 44, right: 1272, bottom: 736, left: 0, radius: 12 };
    expect(cardCorners({ top: 44, right: 300, bottom: 64, left: 90 }, view, card)).toEqual(all(0));
  });

  it('rounds none without a card', () => {
    expect(cardCorners(safeArea, view, undefined)).toEqual(all(0));
  });
});

/** Nested elements, outermost first, each with the given inline style. jsdom lays nothing out. */
function nested(...styles: string[]): HTMLElement[] {
  let parent = document.body;
  return styles.map((style) => {
    const element = document.createElement('div');
    element.setAttribute('style', style);
    parent.append(element);
    parent = element;
    return element;
  });
}

const placed = (element: HTMLElement, box: Box) =>
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(box as DOMRect);

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('clippingAncestors', () => {
  it('lists the ancestors that clip on either axis, nearest first', () => {
    const [outer, , inner, element] = nested(
      'overflow-x: hidden',
      '',
      'overflow-y: auto',
      'overflow-x: hidden; overflow-y: hidden',
    );

    expect(clippingAncestors(element)).toEqual([inner, outer]);
  });
});

describe('measureCard', () => {
  const rounded = 'overflow-x: hidden; overflow-y: hidden; border-top-right-radius: 12px';

  it('measures the nearest ancestor that clips with rounded corners, out to whole pixels', () => {
    const [, card, , frame] = nested(
      rounded,
      rounded,
      'overflow-x: hidden; overflow-y: hidden',
      'border-top-right-radius: 8px',
    );
    placed(card, { top: 44.4, right: 1271.2, bottom: 735.6, left: 0.6 });

    expect(measureCard(frame)).toEqual({ top: 44, right: 1272, bottom: 736, left: 0, radius: 12 });
  });

  it('finds no card where no ancestor clips with rounded corners', () => {
    const [, , frame] = nested(
      'border-top-right-radius: 12px',
      'overflow-x: hidden; overflow-y: hidden',
      '',
    );

    expect(measureCard(frame)).toBeUndefined();
  });
});

describe('overlaySafeArea', () => {
  const windowSized = () => {
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1280);
    vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(800);
  };

  it('insets to the part of the canvas every clipping ancestor shows, out to whole pixels', () => {
    windowSized();
    const [outer, inner, canvas] = nested('', '', '');
    placed(canvas, { top: 20, right: 1300, bottom: 900, left: 50 });
    placed(inner, { top: 44.2, right: 1272, bottom: 2000, left: -10 });
    placed(outer, { top: 0, right: 1290, bottom: 736.5, left: 60 });

    expect(overlaySafeArea(canvas, [inner, outer], { left: 0, bottom: 0 })).toEqual({
      top: 45,
      right: 8,
      bottom: 64,
      left: 60,
    });
  });

  it('keeps the page’s own left and bottom insets', () => {
    windowSized();
    const [canvas] = nested('');
    placed(canvas, { top: 44, right: 1272, bottom: 736, left: 90 });

    expect(overlaySafeArea(canvas, [], { left: 24, bottom: 57 })).toEqual({
      top: 44,
      right: 8,
      bottom: 121,
      left: 114,
    });
  });
});
