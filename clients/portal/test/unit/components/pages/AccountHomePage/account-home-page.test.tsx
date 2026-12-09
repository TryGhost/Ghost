import { render, fireEvent } from '../../../../utils/test-utils';
import type { ContextOverrides } from '../../../../utils/test-utils';
import AccountHomePage from '../../../../../src/components/pages/AccountHomePage/account-home-page';
import { site } from '../../../../../src/utils/fixtures';
import { getSiteData, getNewslettersData } from '../../../../../src/utils/fixtures-generator';

const setup = (overrides?: ContextOverrides) => {
  const { mockDoActionFn, ...utils } = render(<AccountHomePage />, {
    overrideContext: {
      ...overrides,
    },
  });
  return {
    mockDoActionFn,
    utils,
  };
};

describe('Account Home Page', () => {
  test('renders', () => {
    const siteData = getSiteData({ commentsEnabled: 'off' });
    const { utils } = setup({ site: siteData });
    expect(utils.getByRole('button', { name: 'logout' })).toBeInTheDocument();
    expect(utils.queryByText("You're currently not receiving emails")).not.toBeInTheDocument();
    expect(utils.queryByText('Email newsletter')).toBeInTheDocument();
  });

  test('can call signout', () => {
    const { mockDoActionFn, utils } = setup();

    fireEvent.click(utils.getByRole('button', { name: 'logout' }));
    expect(mockDoActionFn).toHaveBeenCalledWith('signout');
  });

  test('can show Manage button for few newsletters', () => {
    const { mockDoActionFn, utils } = setup({ site });

    expect(utils.queryByText('Update your preferences')).toBeInTheDocument();
    expect(utils.queryByText("You're currently not receiving emails")).not.toBeInTheDocument();

    fireEvent.click(utils.getByRole('button', { name: /^Emails/ }));
    expect(mockDoActionFn).toHaveBeenCalledWith('switchPage', {
      lastPage: 'accountHome',
      page: 'accountEmail',
    });
  });

  test('hides Newsletter toggle if newsletters are disabled', () => {
    const siteData = getSiteData({ editorDefaultEmailRecipients: 'disabled' });
    const { utils } = setup({ site: siteData });
    expect(utils.getByRole('button', { name: 'logout' })).toBeInTheDocument();
    expect(utils.queryByText('Email newsletter')).not.toBeInTheDocument();
  });

  test('newsletter settings is not visible when newsletters are disabled and comments are disabled', async () => {
    const siteData = getSiteData({
      editorDefaultEmailRecipients: 'disabled',
      commentsEnabled: 'off',
    });

    const { utils } = setup({ site: siteData });

    expect(utils.queryByText('Email preferences')).not.toBeInTheDocument();
  });

  test('Email preferences / settings is visible when newsletters are disabled and comments are enabled', async () => {
    const newsletterData = getNewslettersData({ numOfNewsletters: 2 });
    const siteData = getSiteData({
      newsletters: newsletterData,
      editorDefaultEmailRecipients: 'disabled',
      commentsEnabled: 'all',
    });

    const { utils } = setup({ site: siteData });

    expect(utils.queryByText('Emails')).toBeInTheDocument();
    expect(utils.queryByText('Update your preferences')).toBeInTheDocument();
    expect(utils.queryByText('Newsletters')).not.toBeInTheDocument(); // there should be no sign of newsletters
  });
});
