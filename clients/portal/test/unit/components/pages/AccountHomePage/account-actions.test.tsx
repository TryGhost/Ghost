import { mockResponse } from '../../../../utils/mock-response';
import { required } from '../../../../utils/assertions';
import { act, fireEvent, render, waitFor } from '../../../../utils/test-utils';
import AccountActions from '../../../../../src/components/pages/AccountHomePage/components/account-actions';
import { getSiteData, getMemberData } from '../../../../../src/utils/fixtures-generator';

async function waitForFetchAndFlush() {
  await waitFor(() => {
    expect(window.fetch).toHaveBeenCalled();
  });
  await act(async () => {});
}

describe('AccountActions', () => {
  describe('Transistor integration', () => {
    const site = { ...getSiteData(), transistor_portal_enabled: true };
    const member = getMemberData({
      name: 'Test User',
      email: 'test@example.com',
      paid: false,
      subscriptions: [],
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    test('shows Podcasts when transistor lab is enabled and API returns member: true', async () => {
      vi.spyOn(window, 'fetch').mockResolvedValue(
        mockResponse({
          ok: true,
          json: async () => ({ member: true, shows: ['show-1'] }),
        }),
      );

      const { queryByText } = render(<AccountActions />, {
        overrideContext: { site, member },
      });

      await waitFor(() => {
        expect(queryByText('Podcasts')).toBeInTheDocument();
      });
    });

    test('does not show Podcasts when API returns member: false', async () => {
      vi.spyOn(window, 'fetch').mockResolvedValue(
        mockResponse({
          ok: true,
          json: async () => ({ member: false, shows: [] }),
        }),
      );

      const { queryByText } = render(<AccountActions />, {
        overrideContext: { site, member },
      });

      await waitForFetchAndFlush();
      expect(queryByText('Podcasts')).not.toBeInTheDocument();
    });

    test('does not show Podcasts when transistor lab is disabled', () => {
      const siteWithoutTransistor = { ...getSiteData(), labs: {} };

      vi.spyOn(window, 'fetch').mockResolvedValue(
        mockResponse({
          ok: true,
          json: async () => ({ member: true, shows: ['show-1'] }),
        }),
      );

      const { queryByText } = render(<AccountActions />, {
        overrideContext: { site: siteWithoutTransistor, member },
      });

      expect(queryByText('Podcasts')).not.toBeInTheDocument();
      expect(window.fetch).not.toHaveBeenCalled();
    });

    test('does not show Podcasts when API call fails', async () => {
      vi.spyOn(window, 'fetch').mockRejectedValue(new Error('Network error'));

      const { queryByText } = render(<AccountActions />, {
        overrideContext: { site, member },
      });

      await waitForFetchAndFlush();
      expect(queryByText('Podcasts')).not.toBeInTheDocument();
    });

    test('does not show Podcasts when API returns non-ok response', async () => {
      vi.spyOn(window, 'fetch').mockResolvedValue(
        mockResponse({
          ok: false,
          status: 500,
        }),
      );

      const { queryByText } = render(<AccountActions />, {
        overrideContext: { site, member },
      });
      await waitForFetchAndFlush();

      expect(queryByText('Podcasts')).not.toBeInTheDocument();
    });

    test('does not show Podcasts when API returns invalid JSON', async () => {
      vi.spyOn(window, 'fetch').mockResolvedValue(
        mockResponse({
          ok: true,
          json: async () => {
            throw new SyntaxError('Unexpected token');
          },
        }),
      );

      const { queryByText } = render(<AccountActions />, {
        overrideContext: { site, member },
      });

      await waitForFetchAndFlush();
      expect(queryByText('Podcasts')).not.toBeInTheDocument();
    });

    test('calls Transistor API with correct member UUID', async () => {
      vi.spyOn(window, 'fetch').mockResolvedValue(
        mockResponse({
          ok: true,
          json: async () => ({ member: true, shows: [] }),
        }),
      );

      render(<AccountActions />, {
        overrideContext: { site, member },
      });

      await waitFor(() => {
        expect(window.fetch).toHaveBeenCalledWith(
          `https://partner.transistor.fm/ghost/member/${member.uuid}`,
          expect.objectContaining({ signal: expect.any(AbortSignal) }),
        );
      });
    });
  });

  describe('Profile row heading', () => {
    const member = getMemberData({ name: 'Test User', email: 'test@example.com' });

    test('is the member name on a site without custom fields', () => {
      const { getByText } = render(<AccountActions />, {
        overrideContext: { site: getSiteData(), member },
      });
      expect(getByText('Test User').tagName).toBe('H3');
    });

    test('is Account on a site with custom fields, whatever the member is called', () => {
      const site = getSiteData({ labs: { membersCustomFields: true } });
      const { getByText, queryByText } = render(<AccountActions />, {
        overrideContext: { site, member },
      });
      expect(getByText('Account').tagName).toBe('H3');
      expect(queryByText('Test User')).not.toBeInTheDocument();
    });
  });

  describe('Profile row keyboard activation', () => {
    // Use the default site (transistor_portal_enabled is false) so these
    // row-interaction tests don't render the Transistor fetch path and can
    // stay synchronous without stubbing window.fetch.
    const site = getSiteData();
    const member = getMemberData({
      name: 'Test User',
      email: 'test@example.com',
      paid: false,
      subscriptions: [],
    });

    test('profile section is keyboard-activatable and opens the edit profile page', () => {
      const { getByText, mockDoActionFn } = render(<AccountActions />, {
        overrideContext: { site, member },
      });

      const profileRow = getByText('test@example.com').closest('section');
      expect(profileRow).toHaveAttribute('role', 'button');
      expect(profileRow).toHaveAttribute('tabindex', '0');

      fireEvent.keyDown(required(profileRow), { key: 'Enter' });
      expect(mockDoActionFn).toHaveBeenCalledWith('switchPage', {
        page: 'accountProfile',
        lastPage: 'accountHome',
      });

      mockDoActionFn.mockClear();
      fireEvent.keyDown(required(profileRow), { key: ' ' });
      expect(mockDoActionFn).toHaveBeenCalledWith('switchPage', {
        page: 'accountProfile',
        lastPage: 'accountHome',
      });

      mockDoActionFn.mockClear();
      fireEvent.keyDown(required(profileRow), { key: 'a' });
      expect(mockDoActionFn).not.toHaveBeenCalled();
    });

    test('clicking the Edit button does not double-trigger the section', () => {
      const { container, mockDoActionFn } = render(<AccountActions />, {
        overrideContext: { site, member },
      });

      const editBtn = container.querySelector('[data-test-button="edit-profile"]');
      fireEvent.click(required(editBtn));

      const switchPageCalls = mockDoActionFn.mock.calls.filter((call) => call[0] === 'switchPage');
      expect(switchPageCalls).toHaveLength(1);
    });
  });
});
