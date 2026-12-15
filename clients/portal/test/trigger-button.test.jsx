import App from '../src/app';
import { appRender, within, waitFor } from './utils/test-utils';
import { site as FixtureSite, member as FixtureMember } from './utils/test-fixtures';
import setupGhostApi from '../src/utils/api.js';
import userEvent from '@testing-library/user-event';

const deepClone = (obj) => JSON.parse(JSON.stringify(obj));

const setup = async ({ site, member = null }) => {
  const ghostApi = setupGhostApi({ siteUrl: 'https://example.com' });
  ghostApi.member.customFields = vi.fn(() => Promise.resolve([]));
  ghostApi.init = vi.fn(() =>
    Promise.resolve({ site: deepClone(site), member: member ? deepClone(member) : null }),
  );

  const utils = appRender(<App api={ghostApi} />);
  const triggerFrame = await utils.findByTitle(/portal-trigger/i);
  const triggerDocument = triggerFrame.contentDocument;
  await waitFor(() => {
    expect(within(triggerDocument).getByTestId('portal-trigger-button')).toBeInTheDocument();
  });
  return { ...utils, triggerDocument };
};

describe('Portal trigger button', () => {
  test('is a button named by its visible text', async () => {
    const { triggerDocument } = await setup({ site: FixtureSite.singleTier.basic });

    const button = within(triggerDocument).getByRole('button', { name: 'Subscribe now' });
    expect(button).toHaveAttribute('type', 'button');
    expect(button).toHaveAttribute('aria-haspopup', 'dialog');
    expect(button).not.toHaveAttribute('aria-label');
  });

  test('is named after the page it opens when it shows only an icon', async () => {
    const site = { ...FixtureSite.singleTier.basic, portal_button_style: 'icon-only' };
    const { triggerDocument } = await setup({ site });

    expect(within(triggerDocument).getByRole('button', { name: 'Sign up' })).toBeInTheDocument();
  });

  test('is named "Sign in" on an invite-only site', async () => {
    const site = { ...FixtureSite.singleTier.onlyFreePlan, portal_button_style: 'icon-only' };
    site.members_signup_access = 'invite';
    const { triggerDocument } = await setup({ site });

    expect(within(triggerDocument).getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
  });

  test('is named "Your account" for a signed-in member', async () => {
    const { triggerDocument } = await setup({
      site: FixtureSite.singleTier.basic,
      member: FixtureMember.free,
    });

    expect(
      within(triggerDocument).getByRole('button', { name: 'Your account' }),
    ).toBeInTheDocument();
  });

  test('opens and closes the popup from the keyboard', async () => {
    const { triggerDocument, queryByTitle, findByTitle } = await setup({
      site: FixtureSite.singleTier.basic,
    });
    const button = within(triggerDocument).getByRole('button', { name: 'Subscribe now' });
    const user = userEvent.setup({ document: triggerDocument });

    // Portal opens on load in tests: the first Enter closes it, the second opens it again.
    await findByTitle(/portal-popup/i);
    button.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(queryByTitle(/portal-popup/i)).not.toBeInTheDocument());

    await user.keyboard('{Enter}');
    expect(await findByTitle(/portal-popup/i)).toBeInTheDocument();
  });
});
