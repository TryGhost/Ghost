import App from '../src/app';
import { appRender, fireEvent, within, waitFor } from './utils/test-utils';
import { site as FixtureSite } from './utils/test-fixtures';
import setupGhostApi from '../src/utils/api.js';
import { makeOutsideInert, rememberFocus } from '../src/utils/modal';

const deepClone = (obj) => JSON.parse(JSON.stringify(obj));

const setup = async ({ site }) => {
  const ghostApi = setupGhostApi({ siteUrl: 'https://example.com' });
  ghostApi.member.customFields = vi.fn(() => Promise.resolve([]));
  ghostApi.init = vi.fn(() => Promise.resolve({ site: deepClone(site), member: null }));

  const pageContent = document.createElement('main');
  // Themes open Portal from links such as this one.
  const opener = document.createElement('a');
  opener.href = '#/portal/signup';
  opener.dataset.portal = 'signup';
  opener.textContent = 'Subscribe';
  pageContent.appendChild(opener);
  document.body.appendChild(pageContent);

  const utils = appRender(<App api={ghostApi} />);
  const triggerButtonFrame = await utils.findByTitle(/portal-trigger/i);

  // Portal opens on load in tests; close it so each test opens it from the trigger button.
  const initialPopup = await utils.findByTitle(/portal-popup/i);
  await waitFor(() => {
    expect(initialPopup.contentDocument.querySelector('[role="dialog"]')).not.toBeNull();
  });
  fireEvent.keyDown(initialPopup.contentDocument.body, { key: 'Escape' });
  await waitFor(() => {
    expect(utils.queryByTitle(/portal-popup/i)).not.toBeInTheDocument();
  });

  const cleanup = () => pageContent.remove();
  return { ...utils, pageContent, opener, triggerButtonFrame, cleanup };
};

const openPopup = async ({ opener, findByTitle }) => {
  opener.focus();
  fireEvent.click(opener);
  const popupFrame = await findByTitle(/portal-popup/i);
  // The frame swaps in its srcdoc document once it loads, so read it again on every try.
  await waitFor(() => {
    expect(popupFrame.contentDocument.querySelector('[role="dialog"]')).not.toBeNull();
  });
  return { popupFrame, popupDocument: popupFrame.contentDocument };
};

describe('Portal popup dialog', () => {
  test('is a modal dialog named by its heading', async () => {
    const utils = await setup({ site: FixtureSite.singleTier.basic });
    const { popupDocument } = await openPopup(utils);

    const dialog = within(popupDocument).getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');

    const headingId = dialog.getAttribute('aria-labelledby');
    expect(headingId).toBeTruthy();
    const heading = popupDocument.getElementById(headingId);
    expect(heading).not.toBeNull();
    expect(heading.textContent).not.toBe('');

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

    const positive = Array.from(popupDocument.querySelectorAll('[tabindex]')).filter(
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
