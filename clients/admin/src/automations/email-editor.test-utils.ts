import { expect } from 'vitest';
import { page, type Locator, userEvent } from 'vitest/browser';
import {
  fakeAutomatedEmails,
  fakeNewsletters,
  fakeOffers,
  fakePosts,
} from '@test-utils/acceptance';

// Endpoints the email editor fetches on open.
export const fakeEmailEditorData = () => {
  fakeAutomatedEmails([]);
  fakeNewsletters([]);
  fakeOffers([]);
  fakePosts([]);
};

export const emailEditor = () => page.getByRole('dialog', { name: 'Edit email', exact: true });
export const emailEditorBody = () => emailEditor().getByTestId('email-editor').getByRole('textbox');

export const minimizeEmailEditor = async () => {
  await emailEditor().getByRole('button', { name: 'Minimize editor' }).click();
  await expect(emailEditor()).toHaveCount(0);
};

// The subject is edited in the email editor, opened from the card's message preview. A card below
// the fold is opened by keyboard: a click scrolls React Flow's wrapper to reach it, which React
// Flow scrolls back on its next frame, so the click can land on whatever is there instead.
export const editEmailSubject = async (card: Locator, subject: string) => {
  const preview = card.getByRole('button', { name: 'Edit email content' });
  await expect.element(preview).toBeVisible();
  (preview.element() as HTMLElement).focus({ preventScroll: true });
  await userEvent.keyboard('{Enter}');
  await emailEditor().getByRole('textbox', { name: 'Subject line' }).fill(subject);
  await minimizeEmailEditor();
};
