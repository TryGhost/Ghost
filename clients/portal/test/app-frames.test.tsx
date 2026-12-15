import { fireEvent, render } from '@testing-library/react';
import { site } from '../src/utils/fixtures';
import App from '../src/app';
import Frame from '../src/components/frame';

const setup = async () => {
  const testState = {
    site,
    member: null,
    action: 'init:success',
    brandColor: site.accent_color,
    page: 'signup',
    initStatus: 'success',
    showPopup: true,
    commentsIsLoading: false,
  };
  const { ...utils } = render(<App testState={testState} />);

  const triggerButtonFrame = await utils.findByTitle(/portal-trigger/i);
  const popupFrame = await utils.findByTitle(/portal-popup/i);
  return {
    popupFrame,
    triggerButtonFrame,
    ...utils,
  };
};

describe.skip('App', () => {
  test('renders popup and trigger frames', async () => {
    const { popupFrame, triggerButtonFrame } = await setup();

    expect(popupFrame).toBeInTheDocument();
    expect(triggerButtonFrame).toBeInTheDocument();
  });
});

describe('Frame', () => {
  test('ignores late load events after unmount', () => {
    const content = 'Frame content';
    const { getByTitle, unmount } = render(<Frame title="Test frame">{content}</Frame>);
    const frame = getByTitle('Test frame');
    if (!(frame instanceof HTMLIFrameElement)) {
      throw new Error('Expected an iframe');
    }
    fireEvent.load(frame);
    expect(frame.contentDocument?.body).toHaveTextContent('Frame content');

    const errors: unknown[] = [];
    const handleError = (event: ErrorEvent) => {
      errors.push(event.error);
      event.preventDefault();
    };
    window.addEventListener('error', handleError);
    try {
      unmount();
      fireEvent.load(frame);
      expect(errors).toEqual([]);
    } finally {
      window.removeEventListener('error', handleError);
    }
  });
});
