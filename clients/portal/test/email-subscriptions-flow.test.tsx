import App from '../src/app';
import { appRender, fireEvent, within, waitFor } from './utils/test-utils';
import {
  newsletters as Newsletters,
  site as FixtureSite,
  member as FixtureMember,
} from './utils/test-fixtures';
import setupGhostApi from '../src/utils/api.js';
import { getMemberData } from '../src/utils/fixtures-generator';
import { frameDocument, withinFrame } from './utils/frame';
import userEvent from '@testing-library/user-event';
import type { UpdateMemberOptions, UpdateNewslettersOptions } from '../src/utils/api';
import type { Member } from '../src/types/member';
import type { Newsletter, Site } from '../src/types/site';

type SetupOptions = {
  site: Site;
  member?: Member | null;
  newsletters: Newsletter[];
};

const setup = async ({ site, member = null, newsletters }: SetupOptions, loggedOut = false) => {
  const ghostApi = setupGhostApi({ siteUrl: 'https://example.com' });
  const baseMember = member ?? getMemberData();
  const memberNewsletters = (selected: Array<Pick<Newsletter, 'id'>> | undefined) =>
    newsletters.filter(({ id }) => selected?.some((chosen) => chosen.id === id));
  ghostApi.member.customFields = vi.fn(() => Promise.resolve([]));
  ghostApi.init = vi.fn(() => {
    return Promise.resolve({
      site,
      member: loggedOut ? null : member,
      offers: [],
      newsletters,
    });
  });

  ghostApi.member.update = vi.fn(({ newsletters: newNewsletters }: UpdateMemberOptions) => {
    return Promise.resolve({
      ...baseMember,
      uuid: member?.uuid ?? baseMember.uuid,
      newsletters: memberNewsletters(newNewsletters),
      enable_comment_notifications: false,
    });
  });

  ghostApi.member.newsletters = vi.fn(() => {
    return Promise.resolve({
      ...baseMember,
      newsletters,
    });
  });

  ghostApi.member.updateNewsletters = vi.fn(
    ({
      uuid: memberUuid,
      newsletters: newNewsletters,
      enableCommentNotifications,
    }: UpdateNewslettersOptions) => {
      if (!memberUuid) {
        throw new Error('Expected a member UUID in this flow');
      }
      return Promise.resolve({
        ...baseMember,
        uuid: memberUuid,
        newsletters: memberNewsletters(newNewsletters),
        enable_comment_notifications: enableCommentNotifications ?? false,
      });
    },
  );

  const utils = appRender(<App api={ghostApi} />);

  const triggerButtonFrame = await utils.findByTitle(/portal-trigger/i);
  const triggerButton = withinFrame(triggerButtonFrame).getByTestId('portal-trigger-button');
  const popupFrame = utils.queryByTitle(/portal-popup/i);
  const popupIframeDocument = frameDocument(popupFrame).documentElement;
  const emailInput = within(popupIframeDocument).queryByLabelText(/email/i);
  const nameInput = within(popupIframeDocument).queryByLabelText(/name/i);
  const submitButton = within(popupIframeDocument).queryByRole('button', { name: 'Continue' });
  const signinButton = within(popupIframeDocument).queryByRole('button', { name: 'Sign in' });
  const siteTitle = within(popupIframeDocument).queryByText(site.title!);
  const freePlanTitle = within(popupIframeDocument).queryByText('Free');
  const monthlyPlanTitle = within(popupIframeDocument).queryByText('Monthly');
  const yearlyPlanTitle = within(popupIframeDocument).queryByText('Yearly');
  const fullAccessTitle = within(popupIframeDocument).queryByText('Full access');
  const accountHomeTitle = within(popupIframeDocument).queryByText('Your account');
  const viewPlansButton = within(popupIframeDocument).queryByRole('button', { name: 'View plans' });
  const manageSubscriptionsButton = within(popupIframeDocument)
    .queryByText('Manage')
    ?.closest('section');
  return {
    ghostApi,
    popupIframeDocument,
    popupFrame,
    triggerButtonFrame,
    triggerButton,
    siteTitle,
    emailInput,
    nameInput,
    signinButton,
    submitButton,
    freePlanTitle,
    monthlyPlanTitle,
    yearlyPlanTitle,
    fullAccessTitle,
    accountHomeTitle,
    viewPlansButton,
    manageSubscriptionsButton,
    ...utils,
  };
};

describe('Newsletter Subscriptions', () => {
  test('list newsletters to subscribe to', async () => {
    const {
      popupFrame,
      triggerButtonFrame,
      accountHomeTitle,
      manageSubscriptionsButton,
      popupIframeDocument,
    } = await setup({
      site: FixtureSite.singleTier.onlyFreePlanWithoutStripe,
      member: FixtureMember.subbedToNewsletter,
      newsletters: Newsletters,
    });
    expect(popupFrame).toBeInTheDocument();
    expect(triggerButtonFrame).toBeInTheDocument();
    expect(accountHomeTitle).toBeInTheDocument();
    expect(manageSubscriptionsButton).toBeInTheDocument();

    // unsure why fireEvent has no effect here
    await userEvent.click(manageSubscriptionsButton!);

    await waitFor(() => {
      const newsletter1 = within(popupIframeDocument).queryByText('Newsletter 1');
      const newsletter2 = within(popupIframeDocument).queryByText('Newsletter 2');
      const emailPreferences = within(popupIframeDocument).queryByText('Email preferences');

      // within(popupIframeDocument).getByText('dslkfjsdlk');
      expect(newsletter1).toBeInTheDocument();
      expect(newsletter2).toBeInTheDocument();
      expect(emailPreferences).toBeInTheDocument();
    });
  });

  test('toggle subscribing to a newsletter', async () => {
    const {
      ghostApi,
      popupFrame,
      triggerButtonFrame,
      accountHomeTitle,
      manageSubscriptionsButton,
      popupIframeDocument,
    } = await setup({
      site: FixtureSite.singleTier.onlyFreePlanWithoutStripe,
      member: FixtureMember.subbedToNewsletter,
      newsletters: Newsletters,
    });
    expect(popupFrame).toBeInTheDocument();
    expect(triggerButtonFrame).toBeInTheDocument();
    expect(accountHomeTitle).toBeInTheDocument();
    expect(manageSubscriptionsButton).toBeInTheDocument();

    await userEvent.click(manageSubscriptionsButton!);

    const newsletter1 = within(popupIframeDocument).queryByText('Newsletter 1');
    expect(newsletter1).toBeInTheDocument();

    // unsubscribe from Newsletter 1
    const subscriptionToggles = within(popupIframeDocument).getAllByTestId('switch-input');
    const newsletter1Toggle = subscriptionToggles[0];
    expect(newsletter1Toggle).toBeInTheDocument();
    await userEvent.click(newsletter1Toggle!);

    // verify that subscription to Newsletter 1 was removed
    const expectedSubscriptions = Newsletters.filter((n) => n.id !== Newsletters[0]!.id).map(
      (n) => ({ id: n.id }),
    );
    expect(ghostApi.member.update).toHaveBeenLastCalledWith({ newsletters: expectedSubscriptions });

    // The checkboxes are aria-hidden (the row is the accessible toggle button),
    // so query them via DOM rather than getAllByRole('checkbox').
    const checkboxes =
      popupIframeDocument.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    const newsletter1Checkbox = checkboxes[0];
    const newsletter2Checkbox = checkboxes[1];

    expect(newsletter1Checkbox).not.toBeChecked();
    expect(newsletter2Checkbox).toBeChecked();

    // resubscribe to Newsletter 1
    await userEvent.click(newsletter1Toggle!);
    expect(newsletter1Checkbox).toBeChecked();
    expect(ghostApi.member.update).toHaveBeenLastCalledWith({
      newsletters: Newsletters.reverse().map((n) => ({ id: n.id })),
    });
  });

  test('unsubscribe from all newsletters when logged in', async () => {
    const {
      ghostApi,
      popupFrame,
      triggerButtonFrame,
      accountHomeTitle,
      manageSubscriptionsButton,
      popupIframeDocument,
    } = await setup({
      site: FixtureSite.singleTier.onlyFreePlanWithoutStripe,
      member: FixtureMember.subbedToNewsletter,
      newsletters: Newsletters,
    });
    expect(popupFrame).toBeInTheDocument();
    expect(triggerButtonFrame).toBeInTheDocument();
    expect(accountHomeTitle).toBeInTheDocument();
    expect(manageSubscriptionsButton).toBeInTheDocument();
    await userEvent.click(manageSubscriptionsButton!);
    const unsubscribeAllButton = within(popupIframeDocument).queryByRole('button', {
      name: 'Unsubscribe from all emails',
    });
    expect(unsubscribeAllButton).toBeInTheDocument();

    fireEvent.click(unsubscribeAllButton!);

    expect(ghostApi.member.update).toHaveBeenCalledWith({
      newsletters: [],
      enableCommentNotifications: false,
    });
    // Verify the local state shows the newsletter as unsubscribed
    const checkboxes =
      popupIframeDocument.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    const newsletter1Checkbox = checkboxes[0];
    const newsletter2Checkbox = checkboxes[1];

    expect(newsletter1Checkbox).not.toBeChecked();
    expect(newsletter2Checkbox).not.toBeChecked();
  });

  test.each([
    ['comment-toggle', 'Comment preferences updated.', 'enable_comment_notifications'],
    [
      'updates-and-announcements-toggle',
      'Email preferences updated.',
      'enable_updates_and_announcements',
    ],
  ])('%s confirms only a saved change', async (toggleTestId, successMessage, field) => {
    const member = {
      ...FixtureMember.subbedToNewsletter,
      enable_comment_notifications: true,
      enable_updates_and_announcements: true,
    };
    const { ghostApi, manageSubscriptionsButton, popupIframeDocument } = await setup({
      site: { ...FixtureSite.singleTier.onlyFreePlanWithoutStripe, labs: { automations: true } },
      member,
      newsletters: Newsletters,
    });
    await userEvent.click(manageSubscriptionsButton!);
    const popup = within(popupIframeDocument);
    const toggle = popup.getByTestId(toggleTestId);
    const input = toggle.querySelector<HTMLInputElement>('input');

    ghostApi.member.update = vi.fn().mockRejectedValue(new Error('Network error'));
    await userEvent.click(input!);

    expect(await popup.findByText('Failed to update newsletter settings')).toBeInTheDocument();
    expect(popup.queryByText(successMessage)).not.toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(input).toBeChecked();

    let resolveUpdate: ((value: Member) => void) | undefined;
    ghostApi.member.update = vi.fn(
      () =>
        new Promise<Member>((resolve) => {
          resolveUpdate = resolve;
        }),
    );
    await userEvent.click(toggle);
    await userEvent.click(toggle);

    expect(ghostApi.member.update).toHaveBeenCalledTimes(1);
    expect(popup.queryByText(successMessage)).not.toBeInTheDocument();

    resolveUpdate!({ ...member, [field]: false });

    expect(await popup.findByText(successMessage)).toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(input).not.toBeChecked();
  });

  describe('from the unsubscribe link > UnsubscribePage', () => {
    test('unsubscribe via email link while not logged in', async () => {
      // Mock window.location
      Object.defineProperty(window, 'location', {
        value: new URL(
          `https://portal.localhost/?action=unsubscribe&uuid=${FixtureMember.subbedToNewsletter.uuid}&newsletter=${Newsletters[0]!.uuid}&key=hashedMemberUuid`,
        ),
        writable: true,
      });

      const { ghostApi, popupFrame, popupIframeDocument } = await setup(
        {
          site: FixtureSite.singleTier.onlyFreePlanWithoutStripe,
          member: FixtureMember.subbedToNewsletter,
          newsletters: Newsletters,
        },
        true,
      );

      // Verify the API was hit to collect subscribed newsletters
      expect(ghostApi.member.newsletters).toHaveBeenLastCalledWith({
        uuid: FixtureMember.subbedToNewsletter.uuid,
        key: 'hashedMemberUuid',
      });
      expect(popupFrame).toBeInTheDocument();

      expect(within(popupIframeDocument).getByText(/will no longer receive/)).toBeInTheDocument();
      // Verify the local state shows the newsletter as unsubscribed
      const checkboxes =
        popupIframeDocument.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
      const newsletter1Checkbox = checkboxes[0];
      const newsletter2Checkbox = checkboxes[1];

      expect(newsletter1Checkbox).not.toBeChecked();
      expect(newsletter2Checkbox).toBeChecked();
    });

    test('unsubscribe via email link while logged in', async () => {
      // Mock window.location
      Object.defineProperty(window, 'location', {
        value: new URL(
          `https://portal.localhost/?action=unsubscribe&uuid=${FixtureMember.subbedToNewsletter.uuid}&newsletter=${Newsletters[0]!.uuid}&key=hashedMemberUuid`,
        ),
        writable: true,
      });

      const { ghostApi, popupFrame, popupIframeDocument, triggerButton, queryByTitle } =
        await setup({
          site: FixtureSite.singleTier.onlyFreePlanWithoutStripe,
          member: FixtureMember.subbedToNewsletter,
          newsletters: Newsletters,
        });

      // Verify the API was hit to collect subscribed newsletters
      expect(ghostApi.member.newsletters).toHaveBeenLastCalledWith({
        uuid: FixtureMember.subbedToNewsletter.uuid,
        key: 'hashedMemberUuid',
      });
      await waitFor(() => {
        expect(ghostApi.member.update).toHaveBeenCalledWith({
          newsletters: Newsletters.filter((n) => n.uuid !== Newsletters[0]!.uuid),
        });
      });
      expect(ghostApi.member.updateNewsletters).not.toHaveBeenCalled();
      // Verify the local state shows the newsletter as unsubscribed
      let checkboxes =
        popupIframeDocument.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
      let newsletter1Checkbox = checkboxes[0];
      let newsletter2Checkbox = checkboxes[1];

      expect(within(popupIframeDocument).getByText(/will no longer receive/)).toBeInTheDocument();

      expect(newsletter1Checkbox).not.toBeChecked();
      expect(newsletter2Checkbox).toBeChecked();

      // Close the UnsubscribePage popup frame
      const popupCloseButton = within(popupIframeDocument).queryByTestId('close-popup');
      await userEvent.click(popupCloseButton!);
      expect(popupFrame).not.toBeInTheDocument();

      // Reopen Portal and go to the unsubscribe page
      await userEvent.click(triggerButton);
      // We have a new popup frame - can't use the old locator from setup
      const newPopupFrame = queryByTitle(/portal-popup/i);
      expect(newPopupFrame).toBeInTheDocument();
      const newPopupIframeDocument = frameDocument(newPopupFrame).documentElement;

      // Open the NewsletterManagement page
      const manageSubscriptionsButton = within(newPopupIframeDocument)
        .queryByText('Manage')
        ?.closest('section');
      await userEvent.click(manageSubscriptionsButton!);

      // Verify that the unsubscribed newsletter is shown as unsubscribed in the new popup
      checkboxes =
        newPopupIframeDocument.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
      newsletter1Checkbox = checkboxes[0];
      newsletter2Checkbox = checkboxes[1];
      expect(newsletter1Checkbox).not.toBeChecked();
      expect(newsletter2Checkbox).toBeChecked();
    });

    test("unsubscribe via another member's email link while logged in", async () => {
      const linkMemberUuid = 'link-member-uuid';
      // Mock window.location: the link belongs to a member other than the logged-in one
      Object.defineProperty(window, 'location', {
        value: new URL(
          `https://portal.localhost/?action=unsubscribe&uuid=${linkMemberUuid}&newsletter=${Newsletters[0]!.uuid}&key=hashedLinkMemberUuid`,
        ),
        writable: true,
      });

      const { ghostApi, popupIframeDocument } = await setup({
        site: FixtureSite.singleTier.onlyFreePlanWithoutStripe,
        member: FixtureMember.subbedToNewsletter,
        newsletters: Newsletters,
      });

      // The request is rejected outright: the link belongs to a different member than
      // the session, so nobody's preferences are touched
      await waitFor(() => {
        expect(
          within(popupIframeDocument).getByText(/belongs to a different email address/),
        ).toBeInTheDocument();
      });
      expect(within(popupIframeDocument).queryByText(/will no longer receive/)).toBeNull();

      // No reads of the link member's data and no writes against anyone
      expect(ghostApi.member.newsletters).not.toHaveBeenCalled();
      expect(ghostApi.member.updateNewsletters).not.toHaveBeenCalled();
      expect(ghostApi.member.update).not.toHaveBeenCalled();
    });

    test('unsubscribe link without a key param', async () => {
      // Mock window.location
      Object.defineProperty(window, 'location', {
        value: new URL(
          `https://portal.localhost/?action=unsubscribe&uuid=${FixtureMember.subbedToNewsletter.uuid}&newsletter=${Newsletters[0]!.uuid}`,
        ),
        writable: true,
      });

      const { ghostApi, popupFrame, popupIframeDocument } = await setup(
        {
          site: FixtureSite.singleTier.onlyFreePlanWithoutStripe,
          member: FixtureMember.subbedToNewsletter,
          newsletters: Newsletters,
        },
        true,
      );

      // Verify the popup frame is not shown
      expect(popupFrame).toBeInTheDocument();
      // Verify the API was hit to collect subscribed newsletters
      expect(ghostApi.member.newsletters).not.toHaveBeenCalled();
      // expect sign in page
      expect(within(popupIframeDocument).queryByText('Sign in')).toBeInTheDocument();
    });
  });
});
