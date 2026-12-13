import { AdminPage } from './admin-page';
import { Locator, Page } from '@playwright/test';
import { userMenuTrigger } from '@tryghost/test-data/selectors/sidebar';

export class LoginPage extends AdminPage {
  readonly emailAddressField: Locator;
  readonly passwordField: Locator;
  readonly signInButton: Locator;
  readonly forgotButton: Locator;
  readonly passwordResetSuccessMessage: Locator;

  constructor(page: Page) {
    super(page);
    this.pageUrl = '/ghost/#/signin';

    this.emailAddressField = page.getByRole('textbox', { name: 'Email address' });
    this.passwordField = page.getByRole('textbox', { name: 'Password' });
    this.signInButton = page.getByRole('button', { name: 'Sign in →' });
    this.forgotButton = page.getByRole('button', { name: 'Forgot?' });
    this.passwordResetSuccessMessage = page.getByRole('status');
  }

  async signIn(email: string, password: string) {
    // A deep-link redirect can still show the previous sign-in form. Wait for
    // the redirect before filling it, otherwise the remount clears the inputs.
    await this.page.waitForURL(this.pageUrl);
    await this.emailAddressField.fill(email);
    await this.passwordField.fill(password);
    await this.signInButton.click();
  }

  /**
   * Waits out the redirect after an Editor, Super Editor or Author signs in. Their home
   * is View site, or Posts with admin7Design on, where View site has no sidebar.
   */
  async waitForStaffHome() {
    await this.page.waitForURL(/\/ghost\/#\/(site|posts)\/?$/);
    await this.page
      .getByRole('button', { name: userMenuTrigger, exact: true })
      .waitFor({ state: 'visible' });
  }

  async requestPasswordReset(email: string) {
    await this.emailAddressField.waitFor({ state: 'visible' });
    await this.emailAddressField.fill(email);
    await this.forgotButton.click();
  }

  async logout() {
    await this.page.goto('/ghost/#/signout');
    await this.signInButton.waitFor({ state: 'visible' });
  }
}
