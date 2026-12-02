import { Locator, Page } from '@playwright/test';
import { MembersListPage } from './members-list-page';

export class SegmentPage extends MembersListPage {
  readonly breadcrumb: Locator;
  readonly membersBreadcrumbLink: Locator;

  constructor(page: Page, slug: string) {
    super(page);
    this.pageUrl = `/ghost/#/members/segments/${slug}`;
    this.breadcrumb = page.getByRole('navigation', { name: 'breadcrumb' });
    this.membersBreadcrumbLink = this.breadcrumb.getByRole('link', { name: 'Members' });
  }

  title(name: string): Locator {
    return this.breadcrumb.getByText(name, { exact: true });
  }
}
