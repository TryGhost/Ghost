import { describe, expect, it, onTestFinished } from 'vitest';
import { page } from 'vitest/browser';
import { getScrollParent } from '@tryghost/shade/utils';

import {
  fakeAdminStats,
  fakeTags,
  renderAdminApp,
  settingsResponse,
  settleTransitions,
  tag,
} from '@test-utils/acceptance';
import { sidebarScreen } from './sidebar.screen';

// The heading and sidebar label have different boxes. Compare the text itself.
function textTop(element: Element) {
  const range = document.createRange();
  range.selectNodeContents(element);
  return range.getBoundingClientRect().top;
}

describe('Large list page titles (admin7Design)', () => {
  it.each([
    { admin7Design: false, large: false },
    { admin7Design: true, large: true },
  ])(
    'enables the list title treatment only inside the frame: admin7Design $admin7Design',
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

  it('keeps the private site badge below the aligned title and clear of navigation', async () => {
    fakeTags(tag.many(50));
    fakeAdminStats.memberCount();
    fakeAdminStats.mrr();
    await renderAdminApp('/tags', {
      labs: { admin7Design: true },
      boot: { browseSettings: { response: settingsResponse({ settings: { is_private: true } }) } },
    });

    await expect.element(page.getByTestId('tags-list')).toBeVisible();
    const badge = sidebarScreen.navLink('Private site: open access settings');
    await expect.element(badge).toBeVisible();
    await expect.element(badge).toHaveAttribute('href', '#/settings/members');
    const siteTitle = sidebarScreen.shellNav().getByText('Test Site', { exact: true }).element();
    const title = page.getByRole('heading', { level: 1, name: 'Tags' }).element();
    getScrollParent(title)!.scrollTo({ top: 200 });
    await expect.poll(() => getComputedStyle(title).fontSize).toBe('18px');
    expect(Math.abs(textTop(title) - textTop(siteTitle))).toBeLessThan(1);

    const badgeBox = badge.element().getBoundingClientRect();
    expect(badgeBox.top).toBeGreaterThanOrEqual(siteTitle.getBoundingClientRect().bottom);
    expect(badgeBox.bottom).toBeLessThan(
      sidebarScreen.navLink('Analytics').element().getBoundingClientRect().top,
    );
  });

  it('settles one title on short and fast scrolls without shifting the list', async () => {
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
    const { height } = header.getBoundingClientRect();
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

    scroller.scrollTo({ top: 12 });
    await expect.poll(fontSize).toBe(18);
    expectStableLayout();

    scroller.scrollTo({ top: 11 });
    await expect.poll(fontSize).toBe(36);
    expectStableLayout();

    scroller.scrollTo({ top: 200 });
    await expect.poll(fontSize).toBe(18);
    expectStableLayout();

    const siteTitle = sidebarScreen.shellNav().getByText('Test Site', { exact: true }).element();
    const siteStyle = getComputedStyle(siteTitle);
    const titleStyle = getComputedStyle(title);
    expect(titleStyle.fontSize).toBe(siteStyle.fontSize);
    expect(titleStyle.fontWeight).toBe(siteStyle.fontWeight);
    await expect.poll(() => titleStyle.letterSpacing).toBe(siteStyle.letterSpacing);
    expect(Math.abs(textTop(title) - textTop(siteTitle))).toBeLessThan(1);
  });

  it('keeps the title compact at minimum padding and expands only near the top', async () => {
    const { innerWidth, innerHeight } = window;
    await page.viewport(1280, 900);
    onTestFinished(() => page.viewport(innerWidth, innerHeight));
    fakeTags(tag.many(50));
    fakeAdminStats.memberCount();
    fakeAdminStats.mrr();
    await renderAdminApp('/tags', { labs: { admin7Design: true } });
    await expect.element(page.getByTestId('tags-list')).toBeVisible();
    const title = page.getByRole('heading', { level: 1, name: 'Tags' }).element();
    const scroller = getScrollParent(title)!;
    const fontSize = () => getComputedStyle(title).fontSize;
    await expect.poll(fontSize).toBe('18px');

    const siteTitle = sidebarScreen.shellNav().getByText('Test Site', { exact: true }).element();
    const titleTop = textTop(title);
    scroller.scrollTo({ top: 4 });
    expect(scroller.scrollTop).toBe(4);
    expect(textTop(title)).toBe(titleTop);
    expect(Math.abs(titleTop - textTop(siteTitle))).toBeLessThan(1);

    scroller.scrollTo({ top: 200 });
    await page.viewport(1728, 900);
    await settleTransitions();
    expect(scroller.scrollTop).toBeGreaterThan(12);
    expect(fontSize()).toBe('18px');

    scroller.scrollTo({ top: 0 });
    await expect.poll(fontSize).toBe('36px');
    await page.viewport(1280, 900);
    await expect.poll(fontSize).toBe('18px');
    await page.viewport(1728, 900);
    await expect.poll(fontSize).toBe('36px');
  });
});
