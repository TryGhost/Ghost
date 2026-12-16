import { describe, expect, it, onTestFinished } from 'vitest';
import { page } from 'vitest/browser';
import { getScrollParent } from '@tryghost/shade/utils';

import { fakeAdminStats, fakeTags, renderAdminApp, tag } from '@test-utils/acceptance';

describe('Large list page titles (admin7Design)', () => {
  it.each([
    { admin7Design: false, large: false },
    { admin7Design: true, large: true },
  ])(
    'shows the list page title large inside the frame: admin7Design $admin7Design',
    async ({ admin7Design, large }) => {
      fakeTags([]);
      // The frame's top bar shows the site's numbers
      fakeAdminStats.memberCount();
      fakeAdminStats.mrr();
      await renderAdminApp('/tags', { labs: { admin7Design } });

      const title = page.getByRole('heading', { level: 1, name: 'Tags' });
      await expect.element(title).toBeVisible();
      if (large) {
        await expect.element(title).toHaveAttribute('data-large-title');
      } else {
        await expect.element(title).not.toHaveAttribute('data-large-title');
        await expect
          .element(page.getByTestId('tags-page'))
          .not.toHaveAttribute('data-large-title-host');
      }
    },
  );

  it('shrinks one visible title as the header sticks without shifting the list', async () => {
    const { innerWidth, innerHeight } = window;
    await page.viewport(1728, 900);
    onTestFinished(() => page.viewport(innerWidth, innerHeight));
    fakeTags(tag.many(50, (i) => ({ name: `Tag ${i + 1}` })));
    fakeAdminStats.memberCount();
    fakeAdminStats.mrr();
    await renderAdminApp('/tags', { labs: { admin7Design: true } });

    const pageRoot = page.getByTestId('tags-page');
    const firstTag = pageRoot.getByRole('link', { name: 'Tag 1', exact: true });
    await expect.element(firstTag).toBeVisible();
    const title = pageRoot.getByRole('heading', { level: 1, name: 'Tags' }).element();
    const header = pageRoot.element().querySelector('[data-list-page="header"]')!;
    const scroller = getScrollParent(title)!;
    const fontSize = () => parseFloat(getComputedStyle(title).fontSize);
    await expect.poll(fontSize).toBe(36);
    const { top, height } = header.getBoundingClientRect();
    const threshold = top - scroller.getBoundingClientRect().top;
    const firstTagTop = firstTag.element().getBoundingClientRect().top;

    function expectStableLayout() {
      expect(pageRoot.element().querySelectorAll('h1')).toHaveLength(1);
      expect(header.querySelector('h1')).toBe(title);
      expect(getComputedStyle(title).opacity).toBe('1');
      expect(header.getBoundingClientRect().height).toBe(height);
      expect(firstTag.element().getBoundingClientRect().top + scroller.scrollTop).toBeCloseTo(
        firstTagTop,
      );
    }

    scroller.scrollTo({ top: threshold / 2 });
    await expect.poll(fontSize).toBeLessThan(36);
    expect(fontSize()).toBeGreaterThan(22);
    expectStableLayout();

    scroller.scrollTo({ top: threshold + 20 });
    await expect.poll(fontSize).toBe(22);
    expectStableLayout();

    scroller.scrollTo({ top: 0 });
    await expect.poll(fontSize).toBe(36);
    expectStableLayout();
  });
});
