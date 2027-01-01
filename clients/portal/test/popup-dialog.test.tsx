import App from '../src/app';
import { appRender, fireEvent, within, waitFor } from './utils/test-utils';
import { site as FixtureSite } from './utils/test-fixtures';
import setupGhostApi from '../src/utils/api';
import { makeOutsideInert, rememberFocus } from '../src/utils/modal';

type Site = typeof FixtureSite.singleTier.basic;

const deepClone = <T,>(obj: T): T => JSON.parse(JSON.stringify(obj));

// Portal renders in iframes; read the frame's document again on every call,
// because the frame swaps in its srcdoc document once it loads.
const getFrameDocument = (frame: HTMLElement) => {
  if (!(frame instanceof HTMLIFrameElement) || !frame.contentDocument) {
    throw new Error('Portal must render in an iframe');
  }
  return frame.contentDocument;
};

const setup = async ({ site }: { site: Site }) => {
  const ghostApi = setupGhostApi({ siteUrl: 'https://example.com', apiUrl: '', apiKey: '' });
  ghostApi.member.customFields = vi.fn(() => Promise.resolve([]));
  ghostApi.init = vi.fn(() => Promise.resolve({ site: deepClone(site), member: null, offers: [] }));

  const pageContent = document.createElement('main');
  // Themes open Portal from links such as this one.
  const opener = document.createElement('a');
  opener.href = '#/portal/signup';
  opener.setAttribute('data-portal', 'signup');
  opener.textContent = 'Subscribe';
  pageContent.appendChild(opener);
  document.body.appendChild(pageContent);

  const utils = appRender(<App api={ghostApi} />);
  const triggerButtonFrame = await utils.findByTitle(/portal-trigger/i);

  // Portal opens on load in tests; close it so each test opens it from the trigger button.
  const initialPopup = await utils.findByTitle(/portal-popup/i);
  await waitFor(() => {
    expect(getFrameDocument(initialPopup).querySelector('[role="dialog"]')).not.toBeNull();
  });
  fireEvent.keyDown(getFrameDocument(initialPopup).body, { key: 'Escape' });
  await waitFor(() => {
    expect(utils.queryByTitle(/portal-popup/i)).not.toBeInTheDocument();
  });

  const cleanup = () => pageContent.remove();
  return { ...utils, pageContent, opener, triggerButtonFrame, cleanup };
};

type SetupResult = Awaited<ReturnType<typeof setup>>;

const openPopup = async ({ opener, findByTitle }: Pick<SetupResult, 'opener' | 'findByTitle'>) => {
  opener.focus();
  fireEvent.click(opener);
  const popupFrame = await findByTitle(/portal-popup/i);
  await waitFor(() => {
    expect(getFrameDocument(popupFrame).querySelector('[role="dialog"]')).not.toBeNull();
  });
  return { popupFrame, popupDocument: getFrameDocument(popupFrame) };
};

describe('Portal popup dialog', () => {
  test('is a modal dialog named by its heading', async () => {
    const utils = await setup({ site: FixtureSite.singleTier.basic });
    const { popupDocument } = await openPopup(utils);

    const dialog = within(popupDocument.body).getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');

    const headingId = dialog.getAttribute('aria-labelledby');
    expect(headingId).toBeTruthy();
    const heading = popupDocument.getElementById(headingId ?? '');
    expect(heading).not.toBeNull();
    expect(heading?.textContent).not.toBe('');

    utils.cleanup();
  });

  test('makes the page behind it inert while open', async () => {
    const utils = await setup({ site: FixtureSite.singleTier.basic });
    const { pageContent, triggerButtonFrame } = utils;
    const { popupFrame } = await openPopup(utils);

    expect(pageContent).toHaveAttribute('inert');
    expect(triggerButtonFrame.closest('[inert]')).not.toBeNull();
    expect(popupFrame.closest('[inert]')).toBeNull();

    utils.cleanup();
  });

  test('frees the page and returns focus to the opener when closed with Escape', async () => {
    const utils = await setup({ site: FixtureSite.singleTier.basic });
    const { pageContent, opener, triggerButtonFrame, queryByTitle } = utils;
    const { popupDocument } = await openPopup(utils);

    fireEvent.keyDown(popupDocument.body, { key: 'Escape' });

    await waitFor(() => {
      expect(queryByTitle(/portal-popup/i)).not.toBeInTheDocument();
    });
    expect(pageContent).not.toHaveAttribute('inert');
    expect(triggerButtonFrame.closest('[inert]')).toBeNull();
    expect(document.activeElement).toBe(opener);

    utils.cleanup();
  });

  test('keeps the tab order of the signup form in reading order', async () => {
    const utils = await setup({ site: FixtureSite.singleTier.basic });
    const { popupDocument } = await openPopup(utils);

    const positive = Array.from(popupDocument.querySelectorAll<HTMLElement>('[tabindex]')).filter(
      (el) => Number(el.getAttribute('tabindex')) > 0,
    );
    expect(positive).toHaveLength(0);

    utils.cleanup();
  });
});

describe('modal helpers', () => {
  test('makeOutsideInert leaves elements that were already inert as they were', () => {
    const outside = document.createElement('div');
    const alreadyInert = document.createElement('div');
    alreadyInert.setAttribute('inert', '');
    const wrapper = document.createElement('div');
    const dialog = document.createElement('div');
    wrapper.appendChild(dialog);
    document.body.append(outside, alreadyInert, wrapper);

    const release = makeOutsideInert(dialog);
    expect(outside).toHaveAttribute('inert');
    expect(wrapper).not.toHaveAttribute('inert');

    release();
    expect(outside).not.toHaveAttribute('inert');
    expect(alreadyInert).toHaveAttribute('inert');

    outside.remove();
    alreadyInert.remove();
    wrapper.remove();
  });

  test('rememberFocus does nothing when the opener has left the page', () => {
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();

    const restore = rememberFocus(document);
    opener.remove();
    expect(() => restore()).not.toThrow();
    expect(document.activeElement).toBe(document.body);
  });
});
