import { afterEach, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { fakePosts, fakePostsListScreen, post, renderAdminApp } from '@test-utils/acceptance';

afterEach(async () => {
  await page.viewport(1280, 800);
});

it.each([390, 640, 1440])('keeps scheduled times mobile-only at %spx', async (width) => {
  await page.viewport(width, 800);
  fakePostsListScreen();
  fakePosts([
    post({ title: 'Scheduled post', status: 'scheduled', published_at: '2027-12-07T09:00:00Z' }),
  ]);
  await renderAdminApp('/posts?type=scheduled', { labs: { admin7Mobile: false } });
  const row = page.getByTestId('posts-list-item').filter({ hasText: 'Scheduled post' });
  await expect.element(row).toBeVisible();
  const compactTime = row.getByText(/09:00, 07 Dec/);
  if (width < 640) {
    await expect.element(compactTime).toBeVisible();
  } else {
    await expect.element(compactTime).not.toBeVisible();
    await row.hover();
    await expect.element(row.getByText(/to be published/)).toBeVisible();
  }
});
