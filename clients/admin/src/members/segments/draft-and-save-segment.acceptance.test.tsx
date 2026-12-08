import { expect, it } from 'vitest';
import { page } from 'vitest/browser';
import {
  currentRoute,
  fakeAdminEndpoint,
  fakeMembers,
  member,
  renderAdminApp,
} from '@test-utils/acceptance';

it('says a segment could not be saved when the server fails, and keeps the name to retry', async () => {
  fakeMembers([member({ name: 'Vip One' })]);
  fakeAdminEndpoint(
    'POST',
    '/segments/',
    { errors: [{ type: 'InternalServerError', message: 'Server error' }] },
    { status: 500 },
  );
  const link = `/members?${new URLSearchParams({ filter: "name:~'Vip'" }).toString()}`;
  await renderAdminApp(link, { labs: { memberSegments: true } });

  await page.getByRole('button', { name: 'Save segment', exact: true }).click();
  await page.getByRole('textbox', { name: 'Segment name' }).fill('Big spenders');
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  await expect.element(page.getByText('Failed to save segment')).toBeVisible();
  await expect
    .element(page.getByRole('textbox', { name: 'Segment name' }))
    .toHaveValue('Big spenders');
  expect(currentRoute()).toBe(link);
});
