import { EmailClient, MailPit } from '@/helpers/services/email/mail-pit';
import { HomePage, PublicPage } from '@/public-pages';
import { MemberDetailsPage, MembersListPage } from '@/admin-pages';
import { Page } from '@playwright/test';
import { PostFactory, createPostFactory } from '@/data-factory';
import { expect, signupViaPortal, test } from '@/helpers/playwright';
import { extractMagicLink } from '@/helpers/services/email/utils';

test.describe('Ghost Public - Member Signup - Types', () => {
  let emailClient: EmailClient;

  test.beforeEach(async () => {
    emailClient = new MailPit();
  });

  async function finishSignupByMagicLinkInEmail(page: Page, emailAddress: string) {
    const messages = await emailClient.searchByRecipient(emailAddress);
    const latestMessage = await emailClient.getMessageDetailed(messages[0]);
    const emailTextBody = latestMessage.Text;

    const magicLink = extractMagicLink(emailTextBody);
    const publicPage = new PublicPage(page);
    await publicPage.goto(magicLink);
    await new HomePage(page).waitUntilLoaded();
  }

  test('signed up with magic link - direct', async ({ page }) => {
    await new HomePage(page).goto();
    const { emailAddress, name } = await signupViaPortal(page);

    await finishSignupByMagicLinkInEmail(page, emailAddress);

    const homePage = new HomePage(page);
    await expect(homePage.accountButton).toBeVisible();

    const membersPage = new MembersListPage(page);
    await membersPage.goto();
    await membersPage.clickMemberByEmail(emailAddress);

    const membersDetailsPage = new MemberDetailsPage(page);

    await expect(membersDetailsPage.signupDetail('Source', 'Direct')).toBeVisible();
    await expect(membersDetailsPage.signupDetail('Page', 'homepage')).toBeVisible();
    await expect(membersDetailsPage.nameInput).toHaveValue(name);
  });

  test('signed up with magic link - direct from post', async ({ page }) => {
    const postFactory: PostFactory = createPostFactory(page.request);
    const post = await postFactory.create({ title: 'Test Post', status: 'published' });

    const homePage = new HomePage(page);
    await homePage.goto();
    await homePage.linkWithPostName(post.title).click();
    // signupViaPortal navigates home, which would cancel a post visit not yet recorded
    await homePage.waitForPathInMemberHistory(`/${post.slug}/`);
    const { emailAddress, name } = await signupViaPortal(page);

    await finishSignupByMagicLinkInEmail(page, emailAddress);

    const membersPage = new MembersListPage(page);
    await membersPage.goto();
    await membersPage.clickMemberByEmail(emailAddress);

    const membersDetailsPage = new MemberDetailsPage(page);

    await expect(membersDetailsPage.signupDetail('Source', 'Direct')).toBeVisible();
    await expect(membersDetailsPage.signupDetail('Page', 'Test Post')).toBeVisible();
    await expect(membersDetailsPage.nameInput).toHaveValue(name);
  });

  test('signed up with magic link - from referrer', async ({ page }) => {
    const postFactory: PostFactory = createPostFactory(page.request);
    const post = await postFactory.create({ title: 'Google Test Post', status: 'published' });

    const homePage = new HomePage(page);
    await homePage.goto('/', { referer: 'https://www.google.com', waitUntil: 'domcontentloaded' });
    await homePage.linkWithPostName(post.title).click();
    // signupViaPortal navigates home, which would cancel a post visit not yet recorded
    await homePage.waitForPathInMemberHistory(`/${post.slug}/`);
    const { emailAddress, name } = await signupViaPortal(page);

    await finishSignupByMagicLinkInEmail(page, emailAddress);

    const membersPage = new MembersListPage(page);
    await membersPage.goto();
    await membersPage.clickMemberByEmail(emailAddress);

    const membersDetailsPage = new MemberDetailsPage(page);

    await expect(membersDetailsPage.signupDetail('Source', 'Google')).toBeVisible();
    await expect(membersDetailsPage.signupDetail('Page', 'Google Test Post')).toBeVisible();
    await expect(membersDetailsPage.nameInput).toHaveValue(name);
  });

  test('signed up with magic link - direct from newsletter', async ({ page }) => {
    const postFactory: PostFactory = createPostFactory(page.request);
    const post = await postFactory.create({ title: 'Newsletter Post', status: 'published' });

    const homePage = new HomePage(page);
    await homePage.goto(`${post.slug}?ref=ghost-newsletter`);
    const { emailAddress, name } = await signupViaPortal(page);

    await finishSignupByMagicLinkInEmail(page, emailAddress);

    const membersPage = new MembersListPage(page);
    await membersPage.goto();
    await membersPage.clickMemberByEmail(emailAddress);

    const membersDetailsPage = new MemberDetailsPage(page);

    await expect(membersDetailsPage.signupDetail('Source', 'ghost newsletter')).toBeVisible();
    await expect(membersDetailsPage.signupDetail('Page', 'Newsletter Post')).toBeVisible();
    await expect(membersDetailsPage.nameInput).toHaveValue(name);
  });

  test('signed up with magic link - utm_source=twitter', async ({ page }) => {
    const postFactory: PostFactory = createPostFactory(page.request);
    const post = await postFactory.create({ title: 'UTM Source Post', status: 'published' });

    const homePage = new HomePage(page);
    await homePage.goto(`${post.slug}?utm_source=twitter`);
    const { emailAddress, name } = await signupViaPortal(page);

    await finishSignupByMagicLinkInEmail(page, emailAddress);

    const membersPage = new MembersListPage(page);
    await membersPage.goto();
    await membersPage.clickMemberByEmail(emailAddress);

    const membersDetailsPage = new MemberDetailsPage(page);

    await expect(membersDetailsPage.signupDetail('Source', 'Twitter')).toBeVisible();
    await expect(membersDetailsPage.signupDetail('Page', 'UTM Source Post')).toBeVisible();
    await expect(membersDetailsPage.nameInput).toHaveValue(name);
  });
});
