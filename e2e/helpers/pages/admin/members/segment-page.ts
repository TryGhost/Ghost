import { Locator, Page } from '@playwright/test';
import { MembersListPage } from './members-list-page';
import { addFilterButton, filterButton } from '@tryghost/test-data/selectors/members';

export class SegmentPage extends MembersListPage {
  readonly breadcrumb: Locator;
  readonly membersBreadcrumbLink: Locator;
  readonly resetButton: Locator;
  readonly saveChangesButton: Locator;
  readonly updateDialog: Locator;
  readonly editSegmentButton: Locator;
  readonly deleteDialog: Locator;

  constructor(page: Page, slug: string) {
    // Segments only have the bar trigger, which is labelled Filter on an empty draft.
    super(page, new RegExp(`^(${filterButton}|${addFilterButton})$`));
    this.pageUrl = `/ghost/#/members/segments/${slug}`;
    this.breadcrumb = page.getByRole('navigation', { name: 'breadcrumb' });
    this.membersBreadcrumbLink = this.breadcrumb.getByRole('link', { name: 'Members' });
    this.resetButton = page.getByRole('button', { name: 'Reset', exact: true });
    this.saveChangesButton = page.getByRole('button', { name: 'Save changes', exact: true });
    this.updateDialog = page.getByRole('alertdialog');
    this.editSegmentButton = page.getByRole('button', { name: 'Edit segment' });
    this.deleteDialog = page.getByRole('alertdialog');
  }

  title(name: string): Locator {
    return this.breadcrumb.getByText(name, { exact: true });
  }

  async openUpdateDialog(): Promise<void> {
    await this.saveChangesButton.click();
    await this.getMenuItem('Update segment').click();
  }

  async updateSegment(): Promise<void> {
    await this.openUpdateDialog();
    await this.updateDialog.getByRole('button', { name: 'Update segment' }).click();
  }

  async saveChangesAsNewSegment(name: string): Promise<void> {
    await this.saveChangesButton.click();
    await this.getMenuItem('Save as new segment').click();
    await this.nameSegment(name);
  }

  async renameSegment(name: string): Promise<void> {
    await this.editSegmentButton.click();
    await this.segmentNameInput.fill(name);
    await this.page.getByRole('button', { name: 'Save', exact: true }).click();
  }

  async openDeleteDialog(): Promise<void> {
    await this.editSegmentButton.click();
    await this.page.getByRole('button', { name: 'Delete', exact: true }).click();
  }
}
