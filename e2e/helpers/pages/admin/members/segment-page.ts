import { Locator, Page } from '@playwright/test';
import { MembersListPage } from './members-list-page';

export class SegmentPage extends MembersListPage {
  readonly breadcrumb: Locator;
  readonly membersBreadcrumbLink: Locator;
  readonly resetButton: Locator;
  readonly saveChangesButton: Locator;
  readonly updateDialog: Locator;

  constructor(page: Page, slug: string) {
    super(page);
    this.pageUrl = `/ghost/#/members/segments/${slug}`;
    this.breadcrumb = page.getByRole('navigation', { name: 'breadcrumb' });
    this.membersBreadcrumbLink = this.breadcrumb.getByRole('link', { name: 'Members' });
    this.resetButton = page.getByRole('button', { name: 'Reset', exact: true });
    this.saveChangesButton = page.getByRole('button', { name: 'Save changes', exact: true });
    this.updateDialog = page.getByRole('alertdialog');
  }

  title(name: string): Locator {
    return this.breadcrumb.getByText(name, { exact: true });
  }

  async updateSegment(): Promise<void> {
    await this.saveChangesButton.click();
    await this.getMenuItem('Update segment').click();
    await this.updateDialog.getByRole('button', { name: 'Update segment' }).click();
  }

  async saveChangesAsNewSegment(name: string): Promise<void> {
    await this.saveChangesButton.click();
    await this.getMenuItem('Save as new segment').click();
    await this.nameSegment(name);
  }
}
