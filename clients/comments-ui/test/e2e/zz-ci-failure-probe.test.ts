import { expect, test } from '@playwright/test';

test('fails on purpose to check failure artifacts reach GitHub', async ({ page }) => {
  await page.setContent('<h1>CI failure probe</h1>');
  expect(1).toBe(2);
});
