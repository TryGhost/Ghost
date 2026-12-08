import { AdminPage } from '@/admin-pages';
import { BasePage } from '@/helpers/pages';
import { Locator, Page } from '@playwright/test';
import {
  cancelDeleteMember,
  confirmDeleteMember,
  memberActions,
  memberCustomFieldEditModal,
  memberCustomFieldsField,
  memberDetailEngagement,
  memberDetailTitle,
  memberLabelsField,
  memberSigninUrl,
  memberSubscriptionToggle,
} from '@tryghost/test-data/selectors/members';

/**
 * Page object for the member detail screen.
 *
 * Menu entries are matched as either a menu item or a button, because the
 * screen renders both: subscription actions live in a Radix menu, while
 * "Add complimentary subscription" is a plain button in the subscriptions
 * section.
 */
const menuAction = (page: Page, name: string) =>
  page.getByRole('menuitem', { name }).or(page.getByRole('button', { name }));

class SettingsSection extends BasePage {
  readonly memberActionsButton: Locator;

  readonly impersonateButton: Locator;
  readonly signOutOfAllDevices: Locator;
  readonly disableCommentingButton: Locator;
  readonly enableCommentingButton: Locator;
  readonly deleteButton: Locator;
  readonly confirmDeleteButton: Locator;
  readonly cancelDeleteButton: Locator;

  constructor(page: Page) {
    super(page);
    this.memberActionsButton = page.getByTestId(memberActions).filter({ visible: true });

    this.impersonateButton = menuAction(page, 'Impersonate');
    this.signOutOfAllDevices = menuAction(page, 'Sign out of all devices');
    this.disableCommentingButton = menuAction(page, 'Disable commenting');
    this.enableCommentingButton = menuAction(page, 'Enable commenting');

    this.deleteButton = menuAction(page, 'Delete member');
    this.confirmDeleteButton = page.getByTestId(confirmDeleteMember).filter({ visible: true });
    this.cancelDeleteButton = page.getByTestId(cancelDeleteMember).filter({ visible: true });
  }
}

export class MemberDetailsPage extends AdminPage {
  readonly nameInput: Locator;
  readonly emailInput: Locator;
  readonly noteInput: Locator;
  readonly labelsInput: Locator;
  readonly labels: Locator;
  readonly newsletterSubscriptionToggles: Locator;

  readonly saveButton: Locator;
  readonly savedButton: Locator;
  readonly membersBackLink: Locator;

  readonly copyLinkButton: Locator;
  readonly magicLinkInput: Locator;

  readonly confirmLeaveButton: Locator;
  readonly settingsSection: SettingsSection;

  readonly activityFeed: Locator;

  readonly disableCommentingModal: Locator;
  readonly disableCommentingConfirmButton: Locator;
  readonly disableCommentingCancelButton: Locator;
  readonly hideCommentsCheckbox: Locator;
  readonly commentingDisabledIndicator: Locator;

  readonly screenTitle: Locator;
  readonly logoutConfirmModal: Locator;

  // Custom fields (the section appears when the site defines a field).
  readonly customFieldsCard: Locator;
  readonly customFieldModal: Locator;
  readonly newsletterSubscriptionCheckboxes: Locator;
  readonly engagementSection: Locator;
  readonly subscriptionActionsButton: Locator;
  readonly compTierOptions: Locator;
  readonly cancelSubscriptionButton: Locator;
  readonly continueSubscriptionButton: Locator;
  readonly removeComplimentaryButton: Locator;

  constructor(page: Page) {
    super(page);
    this.pageUrl = '/ghost/#/members/';

    this.nameInput = page.getByRole('textbox', { name: 'Name' });
    this.emailInput = page.getByRole('textbox', { name: 'Email' });
    this.noteInput = page.getByRole('textbox', { name: 'Note' });
    this.labelsInput = page.getByTestId(memberLabelsField);
    // Each label the member carries is a chip that removes it when pressed.
    this.labels = this.labelsInput.getByRole('button', { name: /^Remove / });
    this.newsletterSubscriptionToggles = page
      .getByTestId(memberSubscriptionToggle)
      .filter({ visible: true });

    this.saveButton = page.getByRole('button', { name: 'Save' });
    this.savedButton = page.getByRole('button', { name: 'Saved' });
    this.membersBackLink = page
      .locator('[data-test-link="members-back"]')
      .filter({ visible: true });
    this.copyLinkButton = page.getByRole('button', { name: 'Copy link' });
    this.magicLinkInput = page.getByTestId(memberSigninUrl).filter({ visible: true });
    this.confirmLeaveButton = page.getByRole('button', { name: 'Leave' });
    this.settingsSection = new SettingsSection(page);

    this.activityFeed = page.getByRole('region', { name: 'Activity' });

    this.disableCommentingModal = page.getByRole('dialog');
    this.disableCommentingConfirmButton = this.disableCommentingModal.getByRole('button', {
      name: 'Disable commenting',
    });
    this.disableCommentingCancelButton = this.disableCommentingModal.getByRole('button', {
      name: 'Cancel',
    });
    this.hideCommentsCheckbox = this.disableCommentingModal.getByRole('switch', {
      name: 'Hide all previous comments',
    });
    // One line of text, or with admin7Design on, a "Comments" label over "Disabled".
    this.commentingDisabledIndicator = page.getByText(/^Comments\s*disabled$/i);

    this.screenTitle = page.getByTestId(memberDetailTitle);
    this.logoutConfirmModal = page.getByRole('alertdialog', {
      name: 'Sign out member from all devices?',
    });
    // The testid sits on the Radix switch, which carries the checked state
    // itself.
    this.newsletterSubscriptionCheckboxes = this.newsletterSubscriptionToggles.and(
      page.getByRole('switch'),
    );
    this.engagementSection = page.getByTestId(memberDetailEngagement).filter({ visible: true });

    this.subscriptionActionsButton = page.getByRole('button', { name: 'Subscription menu' });
    this.cancelSubscriptionButton = menuAction(page, 'Cancel subscription');
    this.continueSubscriptionButton = menuAction(page, 'Continue subscription');
    this.removeComplimentaryButton = menuAction(page, 'Remove complimentary subscription');
    this.compTierOptions = page.getByRole('option');

    this.customFieldsCard = page.getByTestId(memberCustomFieldsField);
    this.customFieldModal = page.getByTestId(memberCustomFieldEditModal);
  }

  // The row's accessible name is "Edit {field}" (plus ": {value}" once set), so
  // a non-exact match finds the row whether or not it holds a value yet.
  customFieldEditButton(fieldName: string): Locator {
    return this.customFieldsCard.getByRole('button', { name: `Edit ${fieldName}` });
  }

  /**
   * Set a scalar (text) custom field's value through its own editor. Each
   * field saves on its own Save, outside the page draft; the modal closes on
   * success.
   */
  async setCustomFieldValue(fieldName: string, value: string): Promise<void> {
    await this.customFieldEditButton(fieldName).click();
    await this.customFieldModal.getByLabel(fieldName).fill(value);
    await this.customFieldModal.getByRole('button', { name: 'Save', exact: true }).click();
    await this.customFieldModal.waitFor({ state: 'detached' });
  }

  /**
   * Fill a composite field's parts, keyed by the label each part carries in the editor.
   * A composite's inputs are labelled per part rather than by the field's own name, so
   * they cannot be reached the way a scalar's single input is.
   */
  async setCompositeCustomFieldValue(
    fieldName: string,
    parts: Record<string, string>,
  ): Promise<void> {
    await this.customFieldEditButton(fieldName).click();

    for (const [partLabel, value] of Object.entries(parts)) {
      const picker = this.customFieldModal.getByRole('combobox', { name: partLabel, exact: true });
      if (await picker.count()) {
        // A country is picked by name from a searchable list rather than typed.
        await picker.click();
        await this.page.getByPlaceholder('Search countries...').fill(value);
        await this.page.getByRole('option', { name: value, exact: true }).click();
      } else {
        await this.customFieldModal.getByLabel(partLabel, { exact: true }).fill(value);
      }
    }

    await this.customFieldModal.getByRole('button', { name: 'Save', exact: true }).click();
    await this.customFieldModal.waitFor({ state: 'detached' });
  }

  /**
   * The custom fields card's row for one field, named for the value it is showing.
   * The row carries its rendered value in its accessible name, which is the only place
   * the detail screen's rendering of a value can be read as one string.
   */
  customFieldRow(fieldName: string): Locator {
    // A publisher names their own fields, so the name can hold regex metacharacters:
    // "Address (home)" would match something other than itself, and "C++" would not
    // compile at all.
    const escaped = fieldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return this.page.getByRole('button', { name: new RegExp(`^Edit ${escaped}: `) });
  }

  /**
   * Removes a complimentary subscription from the first subscription row.
   * Removal always asks for confirmation first.
   */
  async removeComplimentarySubscription(): Promise<void> {
    await this.subscriptionActionsButton.first().click();
    await this.removeComplimentaryButton.click();
    await this.page.getByRole('button', { name: 'Remove', exact: true }).click();
  }

  /**
   * A signup detail in the member's sidebar. Reads "Source — Direct" on one line, or with
   * admin7Design on, a "Source" label over "Direct".
   */
  signupDetail(label: 'Source' | 'Page', value: string): Locator {
    const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return this.page.getByText(new RegExp(`^${label}\\s*—?\\s*${escaped}$`));
  }

  async clickNewsletterSubscriptionToggle(index: number = 0) {
    await this.newsletterSubscriptionToggles.nth(index).click();
  }

  async fillMemberDetails(name: string, email: string, note: string): Promise<void> {
    await this.nameInput.fill(name);
    await this.emailInput.fill(email);
    await this.noteInput.fill(note);
  }

  async labelNames() {
    return await this.labels.allInnerTexts();
  }

  getLabel(labelName: string): Locator {
    return this.labelsInput.getByRole('button', { name: `Remove ${labelName}`, exact: true });
  }

  async addLabel(labelName: string): Promise<void> {
    await this.labelsInput.click();
    await this.page.keyboard.type(labelName);
    await this.page
      .getByRole('option', { name: labelName, exact: true })
      .or(this.page.getByRole('option', { name: `Create "${labelName}"`, exact: true }))
      .click();
    await this.getLabel(labelName).waitFor();
  }

  async removeLabel(labelName: string): Promise<void> {
    await this.getLabel(labelName).click();
  }

  async removeLabels() {
    let labelsCount = await this.labels.count();

    while (labelsCount > 0) {
      await this.labels.last().click();
      labelsCount = await this.labels.count();
    }
  }

  async save(): Promise<void> {
    await this.saveButton.click();
    await this.savedButton.waitFor({ state: 'visible' });
  }

  getActivityEventByText(text: string | RegExp): Locator {
    return this.activityFeed.getByText(text);
  }
}
