import App from '../src/app';
import { appRender, within, waitFor } from './utils/test-utils';
import { site as FixtureSite, member as FixtureMember } from './utils/test-fixtures';
import setupGhostApi from '../src/utils/api';
import userEvent from '@testing-library/user-event';

type Site = typeof FixtureSite.singleTier.basic;
type Member = typeof FixtureMember.free;

const deepClone = <T,>(obj: T): T => JSON.parse(JSON.stringify(obj));

const getTriggerFrameDocument = (frame: HTMLElement) => {
  if (!(frame instanceof HTMLIFrameElement) || !frame.contentDocument) {
    throw new Error('The Portal trigger must render in an iframe');
  }
  return frame.contentDocument;
};

const setup = async ({ site, member = null }: { site: Site; member?: Member | null }) => {
  const ghostApi = setupGhostApi({
    siteUrl: 'https://example.com',
    apiUrl: '',
    apiKey: '',
  });
  ghostApi.member.customFields = vi.fn(() => Promise.resolve([]));
  ghostApi.init = vi.fn(() =>
    Promise.resolve({
      site: deepClone(site),
      member: member ? deepClone(member) : null,
      offers: [],
    }),
  );

  const utils = appRender(<App api={ghostApi} />);
  const triggerFrame = await utils.findByTitle(/portal-trigger/i);
  const triggerFrameDocument = getTriggerFrameDocument(triggerFrame);
  const triggerBody = triggerFrameDocument.body;
  await waitFor(() => {
    expect(within(triggerBody).getByTestId('portal-trigger-button')).toBeInTheDocument();
  });
  return { ...utils, triggerBody };
};

describe('Portal trigger button', () => {
  test('is a button named by its visible text', async () => {
    const { triggerBody } = await setup({ site: FixtureSite.singleTier.basic });

    const button = within(triggerBody).getByRole('button', {
      name: 'Subscribe now',
    });
    expect(button).toHaveAttribute('type', 'button');
    expect(button).toHaveAttribute('aria-haspopup', 'dialog');
    expect(button).not.toHaveAttribute('aria-label');
  });

  test('is named after the page it opens when it shows only an icon', async () => {
    const site = {
      ...FixtureSite.singleTier.basic,
      portal_button_style: 'icon-only',
    };
    const { triggerBody } = await setup({ site });

    expect(within(triggerBody).getByRole('button', { name: 'Sign up' })).toBeInTheDocument();
  });

  test('is named "Sign in" on an invite-only site', async () => {
    const site = {
      ...FixtureSite.singleTier.onlyFreePlan,
      portal_button_style: 'icon-only',
      members_signup_access: 'invite',
    };
    const { triggerBody } = await setup({ site });

    expect(within(triggerBody).getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
  });

  test('is named "Your account" for a signed-in member', async () => {
    const { triggerBody } = await setup({
      site: FixtureSite.singleTier.basic,
      member: FixtureMember.free,
    });

    expect(within(triggerBody).getByRole('button', { name: 'Your account' })).toBeInTheDocument();
  });

  test('opens and closes the popup from the keyboard', async () => {
    const { triggerBody, queryByTitle, findByTitle } = await setup({
      site: FixtureSite.singleTier.basic,
    });
    const button = within(triggerBody).getByRole('button', {
      name: 'Subscribe now',
    });
    const user = userEvent.setup({ document: triggerBody.ownerDocument });

    // Portal opens on load in tests: the first Enter closes it, the second opens it again.
    await findByTitle(/portal-popup/i);
    button.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(queryByTitle(/portal-popup/i)).not.toBeInTheDocument());

    await user.keyboard('{Enter}');
    expect(await findByTitle(/portal-popup/i)).toBeInTheDocument();
  });
});
