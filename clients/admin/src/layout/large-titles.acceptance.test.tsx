import { describe, expect, it } from 'vitest';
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

  it('settles on one title when scrolling stops on either side of the sticky threshold', async () => {
    fakeTags(tag.many(50, (i) => ({ name: `Tag ${i + 1}` })));
    fakeAdminStats.memberCount();
    fakeAdminStats.mrr();
    await renderAdminApp('/tags', { labs: { admin7Design: true } });

    const pageRoot = page.getByTestId('tags-page');
    await expect.element(pageRoot.getByRole('link', { name: 'Tag 1', exact: true })).toBeVisible();
    const large = pageRoot.getByRole('heading', { level: 1, name: 'Tags' }).element();
    const header = pageRoot.element().querySelector('[data-list-page="header"]')!;
    const compact = header.querySelector('h1')!;
    const scroller = getScrollParent(large)!;
    const threshold = header.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    const titleOpacities = () => [
      getComputedStyle(large).opacity,
      getComputedStyle(compact).opacity,
    ];

    scroller.scrollTo({ top: threshold + 8 });
    await expect.poll(titleOpacities).toEqual(['0', '1']);

    scroller.scrollTo({ top: threshold - 8 });
    await expect.poll(titleOpacities).toEqual(['1', '0']);
  });
});
