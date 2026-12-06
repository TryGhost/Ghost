import { describe, expect, it } from 'vitest';
import { resolveNewsletterSpacing } from './newsletter-spacing';

const gutters = (
  contentWidth: 'narrow' | 'default' | 'wide',
  device: 'desktop' | 'mobile',
  layout?: 'flat' | 'card',
) => {
  const { gutter, outerGutter } = resolveNewsletterSpacing(
    { contentWidth, lineSpacing: 'default' },
    device,
    layout,
  );
  return { gutter, outerGutter };
};

describe('resolveNewsletterSpacing', () => {
  it('uses one gutter for everything on desktop, in either layout', () => {
    expect(gutters('narrow', 'desktop')).toEqual({ gutter: 72, outerGutter: 72 });
    expect(gutters('default', 'desktop', 'card')).toEqual({ gutter: 44, outerGutter: 44 });
    expect(gutters('wide', 'desktop', 'flat')).toEqual({ gutter: 20, outerGutter: 20 });
  });

  // Measured in the real email at 375px: the card fills the screen, the text sits at the
  // phone gutter and the header and sections 10px further out.
  it('matches the card email on phones', () => {
    expect(gutters('narrow', 'mobile', 'card')).toEqual({ gutter: 28, outerGutter: 18 });
    expect(gutters('default', 'mobile', 'card')).toEqual({ gutter: 24, outerGutter: 14 });
    expect(gutters('wide', 'mobile', 'card')).toEqual({ gutter: 20, outerGutter: 10 });
  });

  // The flat email's content sits 4px in from the screen edge on phones.
  it('matches the flat email on phones', () => {
    expect(gutters('narrow', 'mobile', 'flat')).toEqual({ gutter: 32, outerGutter: 22 });
    expect(gutters('default', 'mobile', 'flat')).toEqual({ gutter: 28, outerGutter: 18 });
    expect(gutters('wide', 'mobile', 'flat')).toEqual({ gutter: 24, outerGutter: 14 });
  });

  it('treats a missing layout as flat', () => {
    expect(gutters('default', 'mobile')).toEqual(gutters('default', 'mobile', 'flat'));
  });
});
