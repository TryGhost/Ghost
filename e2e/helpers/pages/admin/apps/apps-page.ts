import * as sel from '@tryghost/test-data/selectors/apps';
import { AdminPage } from '@/admin-pages';
import { AppInstallDialog } from './app-install-dialog';
import { Locator, Page } from '@playwright/test';

/** The Apps list, and the install link that opens a review over it. */
export class AppsPage extends AdminPage {
  readonly browseLink: Locator;
  readonly rows: Locator;
  /** On the row of an app waiting for approval. */
  readonly reviewChangesLink: Locator;
  readonly installDialog: AppInstallDialog;
  /** What staff who can't install apps see when they open an install link. */
  readonly notAllowedDialog: Locator;
  /** Admin's page for a route that doesn't exist, which Apps is while its Labs flag is off. */
  readonly notFound: Locator;

  constructor(page: Page) {
    super(page);
    this.pageUrl = '/ghost/#/apps';
    this.browseLink = page.getByRole('link', { name: 'Browse apps', exact: true });
    this.rows = page.getByTestId(sel.appsListRow);
    this.reviewChangesLink = this.rows.getByRole('link', {
      name: sel.reviewChangesLink,
      exact: true,
    });
    this.installDialog = new AppInstallDialog(page);
    this.notAllowedDialog = page.getByTestId(sel.appInstallNotAllowedDialog);
    this.notFound = page.getByRole('heading', { name: sel.notFoundHeading });
  }

  async gotoInstallLink(manifestUrl: string): Promise<void> {
    await this.goto(`/ghost/#/apps/install?manifest=${encodeURIComponent(manifestUrl)}`);
  }
}
