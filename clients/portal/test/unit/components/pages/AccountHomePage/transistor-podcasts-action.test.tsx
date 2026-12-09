import { fireEvent } from '@testing-library/react';
import { vi } from 'vitest';
import { render } from '../../../../utils/test-utils';
import TransistorPodcastsAction from '../../../../../src/components/pages/AccountHomePage/components/transistor-podcasts-action';

describe('TransistorPodcastsAction', () => {
  const TEST_UUID = '12345678-1234-4123-8123-123456789abc';

  const setup = ({
    hasPodcasts,
    memberUuid,
    settings,
  }: {
    hasPodcasts?: boolean;
    memberUuid?: string | null;
    settings?: { url_template?: string };
  } = {}) => {
    const { mockDoActionFn, ...utils } = render(
      <TransistorPodcastsAction
        hasPodcasts={hasPodcasts}
        memberUuid={memberUuid}
        settings={settings}
      />,
      {
        overrideContext: {},
      },
    );
    return { mockDoActionFn, ...utils };
  };

  test('renders nothing when hasPodcasts is false', () => {
    const { queryByText } = setup({ hasPodcasts: false, memberUuid: 'test-uuid' });
    expect(queryByText('Podcasts')).not.toBeInTheDocument();
    expect(queryByText('Manage')).not.toBeInTheDocument();
  });

  test('renders nothing when memberUuid is missing', () => {
    const { queryByText } = setup({ hasPodcasts: true, memberUuid: null });
    expect(queryByText('Podcasts')).not.toBeInTheDocument();
  });

  test('renders Podcasts section with Manage link when hasPodcasts is true', () => {
    const { queryByText } = setup({ hasPodcasts: true, memberUuid: TEST_UUID });
    expect(queryByText('Podcasts')).toBeInTheDocument();
    expect(queryByText('Manage')).toBeInTheDocument();
  });

  test('Manage link points to correct Transistor URL', () => {
    const { getByText } = setup({ hasPodcasts: true, memberUuid: TEST_UUID });
    const link = getByText('Manage');
    expect(link.getAttribute('href')).toBe(`https://partner.transistor.fm/ghost/${TEST_UUID}`);
  });

  describe('Manage link click', () => {
    beforeEach(() => {
      vi.stubGlobal('location', { href: 'https://example.com/' });
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    test('opens the Transistor URL in the site page on a plain click', () => {
      const { getByText } = setup({ hasPodcasts: true, memberUuid: TEST_UUID });

      fireEvent.click(getByText('Manage'));

      expect(window.location.href).toBe(`https://partner.transistor.fm/ghost/${TEST_UUID}`);
    });

    test('leaves a modified click to the browser', () => {
      const { getByText } = setup({ hasPodcasts: true, memberUuid: TEST_UUID });
      const link = getByText('Manage');
      link.addEventListener('click', (e) => e.preventDefault());

      fireEvent.click(link, { metaKey: true });

      expect(window.location.href).toBe('https://example.com/');
    });
  });

  test('Manage link uses a custom https URL template', () => {
    const { getByText } = setup({
      hasPodcasts: true,
      memberUuid: TEST_UUID,
      settings: { url_template: 'https://podcasts.example.com/members/{memberUuid}' },
    });
    expect(getByText('Manage').getAttribute('href')).toBe(
      `https://podcasts.example.com/members/${TEST_UUID}`,
    );
  });

  test('Manage link uses a custom http URL template', () => {
    const { getByText } = setup({
      hasPodcasts: true,
      memberUuid: TEST_UUID,
      settings: { url_template: 'http://podcasts.example.com/{memberUuid}' },
    });
    expect(getByText('Manage').getAttribute('href')).toBe(
      `http://podcasts.example.com/${TEST_UUID}`,
    );
  });

  test.each([
    ['javascript:alert(document.domain)'],
    ['JaVaScRiPt:alert(1)'],
    ['  javascript:alert(1)'],
    ['java\tscript:alert(1)'],
    ['data:text/html,<script>alert(1)</script>'],
    ['vbscript:msgbox(1)'],
    ['//podcasts.example.com/{memberUuid}'],
    ['/relative/{memberUuid}'],
    ['not a url'],
  ])('Manage link falls back to the default URL for the template %j', (urlTemplate) => {
    const { getByText } = setup({
      hasPodcasts: true,
      memberUuid: TEST_UUID,
      settings: { url_template: urlTemplate },
    });
    expect(getByText('Manage').getAttribute('href')).toBe(
      `https://partner.transistor.fm/ghost/${TEST_UUID}`,
    );
  });
});
