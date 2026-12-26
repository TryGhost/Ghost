import { afterEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { buildLexicalParagraph } from '@tryghost/test-data';

import {
  configResponse,
  currentRoute,
  currentUserResponse,
  fakeAdminEndpoint,
  fakeAdminStats,
  fakeEmailPreview,
  fakeLabels,
  fakeNewsletters,
  fakePages,
  fakePosts,
  fakePostsListScreen,
  fakeSnippets,
  fakeTiers,
  label,
  newsletter,
  post,
  renderAdminApp,
  settingsResponse,
  settleTransitions,
  staffRole,
  submittedPost,
  tier,
  type Newsletter,
} from '@test-utils/acceptance';
import { editorScreen } from '@/editor/editor.screen';
import { previewScreen } from '@/editor/preview/preview.screen';
import { publishScreen } from '@/editor/publish/publish.screen';
import { postsListScreen } from '@/posts/list/posts-list.screen';
import { deferred } from '@/utils/deferred';

const POST_ID = 'abc123';
const POST_UUID = 'post-uuid';
const SITE_URL = 'http://test.com';
const CURRENT_USER = currentUserResponse().users[0];

const WEEKLY = newsletter({ slug: 'weekly', name: 'Weekly', status: 'active' });
const MONTHLY = newsletter({ slug: 'monthly-roundup', name: 'Monthly roundup', status: 'active' });
const DAILY = newsletter({ slug: 'daily-brief', name: 'Daily brief', status: 'active' });

const SESSION_GONE = {
  errors: [{ type: 'UnauthorizedError', message: 'Authorization failed' }],
};
const SAVE_FAILED = {
  errors: [{ type: 'InternalServerError', message: 'The post could not be saved.' }],
};
const PASSWORD = 'hunter22';

/** A site whose bulk email provider is configured, so the flow offers a send. */
function emailSite(settings: Record<string, unknown> = {}) {
  return {
    boot: {
      browseSettings: {
        response: settingsResponse({
          settings: {
            mailgun_domain: 'mail.test.com',
            mailgun_api_key: 'key',
            mailgun_base_url: 'https://api.mailgun.net/v3',
            ...settings,
          },
        }),
      },
    },
  };
}

/**
 * The reads the header's publish inputs, preview and email size check make,
 * plus the screens a publish leaves for.
 */
function publishChrome(newsletters: Newsletter[]) {
  fakeSnippets([]);
  fakePosts([]);
  fakePages([]);
  fakeEmailPreview();
  fakePostsListScreen();
  fakeAdminStats.postReferrers(POST_ID, []);
  fakeAdminStats.postGrowth(POST_ID);
  fakeAdminStats.mrr();
  fakeNewsletters(newsletters);
  fakeAdminEndpoint('GET', /^\/members\/\?.*order=id/, {
    members: [],
    meta: { pagination: { page: 1, limit: 1, pages: 1, total: 20, next: null, prev: null } },
  });
}

/**
 * A draft that answers saves the way Ghost does: a send creates the email
 * pending, and the flow's email confirmation reads it back as submitted.
 */
function fakeSavableDraft(
  overrides: Record<string, unknown> = {},
  {
    holdFirstSave,
    failFirstSave = false,
  }: { holdFirstSave?: Promise<void>; failFirstSave?: boolean } = {},
) {
  let current: Record<string, unknown> = {
    ...post({
      id: POST_ID,
      uuid: POST_UUID,
      title: 'Hello from React',
      slug: 'hello-from-react',
      status: 'draft',
      url: `${SITE_URL}/hello-from-react/`,
      lexical: buildLexicalParagraph('Hello from React'),
      updated_at: '2026-01-01T00:00:00.000Z',
      published_at: null,
      tags: [],
      authors: [{ id: String(CURRENT_USER.id) }],
    }),
    ...overrides,
  };
  let attempts = 0;
  let saves = 0;

  fakeAdminEndpoint('GET', new RegExp(`^/posts/${POST_ID}/\\?`), ({ url }) => {
    const email = current.email as { status: string } | null | undefined;
    if (email?.status === 'pending' && new URL(url).searchParams.get('include') === 'email') {
      current.email = { ...email, status: 'submitted', error: null };
    }
    return { posts: [current] };
  });

  return fakeAdminEndpoint('PUT', new RegExp(`^/posts/${POST_ID}/\\?`), async ({ body, url }) => {
    attempts += 1;
    if (attempts === 1) {
      await holdFirstSave;
      if (failFirstSave) {
        return Response.json(SAVE_FAILED, { status: 500 });
      }
    }
    saves += 1;
    const submitted = (body as { posts: Record<string, unknown>[] }).posts[0];
    current = { ...current, ...submitted, updated_at: `2026-01-01T00:00:0${saves}.000Z` };
    if (url.includes('newsletter=')) {
      current.email = { id: 'email-1', status: 'pending', email_count: 20, opened_count: 0 };
    }
    return { posts: [current] };
  });
}

/** Changes the post's access in the settings sidebar, which saves a draft at once. */
async function chooseAccess(label: string) {
  await editorScreen.settingsToggle().click();
  await expect.element(editorScreen.settingsSidebar()).toBeVisible();
  await settleTransitions();
  await editorScreen.settingsVisibility().click();
  await editorScreen.settingsVisibilityOption(label).click();
}

/** Opens the preview's email and sends a test to the current user. */
async function sendTestFromPreview() {
  await editorScreen.previewButton().click();
  await previewScreen.emailTab().click();
  await previewScreen.testEmailButton().click();
  await previewScreen.sendTestEmailButton().click();
}

afterEach(() => {
  localStorage.removeItem('ghost-last-published-post');
  localStorage.removeItem('ghost-last-scheduled-post');
});

/** Publish and preview journeys from the editor header through to the request they send. */
describe('Editor publish journeys', () => {
  it('publishes and sends to specific tiers and labels', async () => {
    publishChrome([WEEKLY]);
    fakeTiers([
      tier({ slug: 'gold', name: 'Gold', active: true }),
      tier({ slug: 'silver', name: 'Silver', active: true }),
    ]);
    fakeLabels([label({ slug: 'vip', name: 'VIP' })]);
    const saveApi = fakeSavableDraft();
    await renderAdminApp(`/editor/post/${POST_ID}`, emailSite());

    await expect.element(editorScreen.publishButton()).toBeEnabled();
    await editorScreen.publishButton().click();
    await publishScreen.setting('email-recipients').click();
    await publishScreen.recipientFree().click();
    await publishScreen.recipientSpecific().click();
    await publishScreen.recipientSearch().click();
    await publishScreen.recipientOption('Gold').click();
    await publishScreen.recipientSearch().click();
    await publishScreen.recipientOption('VIP').click();
    // The list stays open after a pick, over the Continue button at Admin's 10px rem.
    await publishScreen.options().getByRole('heading', { name: 'Ready, set, publish.' }).click();
    await publishScreen.continueButton().click();
    await publishScreen.confirmButton().click();

    await expect.poll(currentRoute).toBe(`/posts/analytics/${POST_ID}`);
    expect(submittedPost(saveApi)).toMatchObject({ status: 'published' });
    const params = new URL(saveApi.lastRequest?.url ?? '').searchParams;
    expect(params.get('newsletter')).toBe('weekly');
    expect(params.get('email_segment')).toBe("tier:'gold',label:'vip'");
  });

  it('publishes and sends to default recipients saved as a bare tier id', async () => {
    publishChrome([WEEKLY]);
    const gold = tier({ id: '66b68362d3360500077ad2d2', slug: 'gold', name: 'Gold', active: true });
    fakeTiers([gold, tier({ slug: 'silver', name: 'Silver', active: true })]);
    fakeLabels([label({ slug: 'vip', name: 'VIP' })]);
    const saveApi = fakeSavableDraft();
    await renderAdminApp(
      `/editor/post/${POST_ID}`,
      emailSite({
        editor_default_email_recipients: 'filter',
        editor_default_email_recipients_filter: `${gold.id},label:vip`,
      }),
    );

    await expect.element(editorScreen.publishButton()).toBeEnabled();
    await editorScreen.publishButton().click();
    await publishScreen.setting('email-recipients').click();
    await expect.element(page.getByRole('button', { name: 'Remove Gold' })).toBeVisible();
    await publishScreen.continueButton().click();
    await publishScreen.confirmButton().click();

    await expect.poll(currentRoute).toBe(`/posts/analytics/${POST_ID}`);
    const params = new URL(saveApi.lastRequest?.url ?? '').searchParams;
    expect(params.get('email_segment')).toBe(`tier_id:${gold.id},label:'vip'`);
  });

  it('sends an editor who emails a post to the posts list, not post analytics', async () => {
    publishChrome([WEEKLY]);
    const published = post({ id: POST_ID, title: 'Hello from React', status: 'published' });
    fakePosts(({ filter }) => (filter === `id:${POST_ID}` ? [published] : []));
    fakeTiers([]);
    fakeLabels([]);
    const saveApi = fakeSavableDraft();
    const me = currentUserResponse();
    me.users[0].roles = [staffRole({ name: 'Editor' })];
    const site = emailSite();
    await renderAdminApp(`/editor/post/${POST_ID}`, {
      ...site,
      boot: { ...site.boot, browseMe: { response: me } },
    });

    await expect.element(editorScreen.publishButton()).toBeEnabled();
    await editorScreen.publishButton().click();
    await publishScreen.continueButton().click();
    await publishScreen.confirmButton().click();

    await expect.poll(currentRoute).toBe('/posts');
    await expect.element(postsListScreen.celebrationModal()).toMatchTextContent('Hello from React');
    const params = new URL(saveApi.lastRequest?.url ?? '').searchParams;
    expect(params.get('newsletter')).toBe('weekly');
  });

  it.each([
    ['Administrator', 'count.active_members', ['Weekly (1,200)', 'Monthly roundup (34)']],
    ['Editor', null, ['Weekly', 'Monthly roundup']],
  ] as const)(
    'offers the newsletters with member counts for admins only (%s)',
    async (role, include, options) => {
      publishChrome([]);
      fakeTiers([]);
      fakeLabels([]);
      // Core counts each newsletter's members only when the browse includes them.
      const newslettersApi = fakeNewsletters(({ url }) => {
        const counted = new URL(url).searchParams.get('include') === 'count.active_members';
        return [
          newsletter({
            ...WEEKLY,
            count: counted ? { posts: 0, active_members: 1200 } : undefined,
          }),
          newsletter({
            ...MONTHLY,
            sort_order: 1,
            count: counted ? { posts: 0, active_members: 34 } : undefined,
          }),
        ];
      });
      fakeSavableDraft();
      const me = currentUserResponse();
      me.users[0].roles = [staffRole({ name: role })];
      const site = emailSite();
      await renderAdminApp(`/editor/post/${POST_ID}`, {
        ...site,
        boot: { ...site.boot, browseMe: { response: me } },
      });

      await expect.element(editorScreen.publishButton()).toBeEnabled();
      await editorScreen.publishButton().click();
      await publishScreen.setting('email-recipients').click();
      await page.getByRole('combobox', { name: 'Newsletter' }).click();

      for (const name of options) {
        await expect.element(page.getByRole('option', { name, exact: true })).toBeVisible();
      }
      const includes = newslettersApi.requests.map(({ url }) =>
        new URL(url).searchParams.get('include'),
      );
      expect([...new Set(includes)]).toEqual([include]);
    },
  );

  it('defaults the recipients to an access change whose save is still out', async () => {
    publishChrome([WEEKLY]);
    fakeTiers([]);
    const accessSaved = deferred<void>();
    const saveApi = fakeSavableDraft(
      { visibility: 'public' },
      { holdFirstSave: accessSaved.promise },
    );
    await renderAdminApp(`/editor/post/${POST_ID}`, emailSite());
    await expect.element(editorScreen.publishButton()).toBeEnabled();

    await chooseAccess('Paid-members only');
    await expect.poll(() => saveApi.requests.length).toBe(1);
    await userEvent.keyboard('{Meta>}{Shift>}p{/Shift}{/Meta}');

    await expect
      .element(publishScreen.setting('email-recipients'))
      .toMatchTextContent('20 paid subscribers');

    accessSaved.resolve();
    await publishScreen.continueButton().click();
    await publishScreen.confirmButton().click();

    await expect.poll(currentRoute).toBe(`/posts/analytics/${POST_ID}`);
    expect(submittedPost(saveApi, 0)).toMatchObject({ visibility: 'paid' });
    expect(submittedPost(saveApi)).toMatchObject({ status: 'published' });
    const params = new URL(saveApi.lastRequest?.url ?? '').searchParams;
    expect(params.get('email_segment')).toBe('status:-free');
  });

  it('defaults the recipients to a tier picked while its save is still out', async () => {
    publishChrome([WEEKLY]);
    const silver = tier({ slug: 'silver', name: 'Silver', active: true });
    fakeTiers([tier({ slug: 'gold', name: 'Gold', active: true }), silver]);
    const accessSaved = deferred<void>();
    const saveApi = fakeSavableDraft(
      { visibility: 'tiers', tiers: [silver] },
      { holdFirstSave: accessSaved.promise },
    );
    await renderAdminApp(`/editor/post/${POST_ID}`, emailSite());
    await expect.element(editorScreen.publishButton()).toBeEnabled();

    await editorScreen.settingsToggle().click();
    await expect.element(editorScreen.settingsSidebar()).toBeVisible();
    await settleTransitions();
    await editorScreen.toggleSettingsTier('Gold');
    await expect.poll(() => saveApi.requests.length).toBe(1);
    await userEvent.keyboard('{Meta>}{Shift>}p{/Shift}{/Meta}');
    await expect.element(publishScreen.continueButton()).toBeVisible();

    accessSaved.resolve();
    await publishScreen.continueButton().click();
    await publishScreen.confirmButton().click();

    await expect.poll(currentRoute).toBe(`/posts/analytics/${POST_ID}`);
    const params = new URL(saveApi.lastRequest?.url ?? '').searchParams;
    expect(params.get('email_segment')?.split(',').sort()).toEqual([
      "tier:'gold'",
      "tier:'silver'",
    ]);
  });

  it('defaults the recipients to an access change a failed save left, saving it first', async () => {
    publishChrome([WEEKLY]);
    fakeTiers([]);
    const saveApi = fakeSavableDraft({ visibility: 'public' }, { failFirstSave: true });
    await renderAdminApp(`/editor/post/${POST_ID}`, emailSite());
    await expect.element(editorScreen.publishButton()).toBeEnabled();

    await chooseAccess('Paid-members only');
    await expect.element(editorScreen.saveError()).toBeVisible();
    await userEvent.keyboard('{Meta>}{Shift>}p{/Shift}{/Meta}');

    await expect
      .element(publishScreen.setting('email-recipients'))
      .toMatchTextContent('20 paid subscribers');

    await publishScreen.continueButton().click();
    await publishScreen.confirmButton().click();

    await expect.poll(currentRoute).toBe(`/posts/analytics/${POST_ID}`);
    expect(saveApi.requests).toHaveLength(3);
    expect(submittedPost(saveApi, 1)).toMatchObject({ status: 'draft', visibility: 'paid' });
    expect(submittedPost(saveApi)).toMatchObject({ status: 'published' });
    const params = new URL(saveApi.lastRequest?.url ?? '').searchParams;
    expect(params.get('email_segment')).toBe('status:-free');
  });

  it('offers no email options while member signup is off', async () => {
    publishChrome([WEEKLY]);
    fakeTiers([]);
    fakeLabels([]);
    const saveApi = fakeSavableDraft();
    await renderAdminApp(`/editor/post/${POST_ID}`, emailSite({ members_signup_access: 'none' }));

    await expect.element(editorScreen.publishButton()).toBeEnabled();
    await editorScreen.publishButton().click();
    await expect.element(publishScreen.options()).toBeVisible();
    await expect
      .element(publishScreen.setting('publish-type'))
      .toMatchTextContent('Publish on site');
    await expect.element(publishScreen.setting('publish-type')).toBeDisabled();
    await expect(publishScreen.setting('email-recipients')).toHaveCount(0);

    await publishScreen.continueButton().click();
    await publishScreen.confirmButton().click();

    await expect.poll(currentRoute).toBe('/posts');
    expect(submittedPost(saveApi)).toMatchObject({ status: 'published' });
    expect(saveApi.lastRequest?.url).not.toContain('newsletter=');
  });

  it('reminds about {first_name} outside an Email card before opening the flow', async () => {
    publishChrome([WEEKLY]);
    fakeTiers([]);
    fakeLabels([]);
    fakeSavableDraft({ lexical: buildLexicalParagraph('Hello {first_name},') });
    await renderAdminApp(`/editor/post/${POST_ID}`, emailSite());

    await expect.element(editorScreen.publishButton()).toBeEnabled();
    await editorScreen.publishButton().click();
    await expect.element(publishScreen.firstNameReminder()).toBeVisible();
    await expect(publishScreen.options()).toHaveCount(0);

    await page.getByRole('button', { name: 'Continue to publish' }).click();
    await expect.element(publishScreen.options()).toBeVisible();
  });

  it('does not remind about {first_name} while the post cannot be emailed', async () => {
    publishChrome([WEEKLY]);
    fakeTiers([]);
    fakeLabels([]);
    fakeSavableDraft({ lexical: buildLexicalParagraph('Hello {first_name},') });
    await renderAdminApp(`/editor/post/${POST_ID}`, emailSite({ members_signup_access: 'none' }));

    await expect.element(editorScreen.publishButton()).toBeEnabled();
    await editorScreen.publishButton().click();

    await expect.element(publishScreen.options()).toBeVisible();
    await expect(publishScreen.firstNameReminder()).toHaveCount(0);
  });

  it('shows only the TK reminder when the post also has {first_name}', async () => {
    publishChrome([WEEKLY]);
    fakeTiers([]);
    fakeLabels([]);
    fakeSavableDraft({
      title: 'TK in title',
      lexical: buildLexicalParagraph('Hello {first_name},'),
    });
    await renderAdminApp(`/editor/post/${POST_ID}`, emailSite());

    await expect.element(editorScreen.publishButton()).toBeEnabled();
    await editorScreen.publishButton().click();
    await expect.element(publishScreen.tkReminder()).toBeVisible();
    await expect(publishScreen.firstNameReminder()).toHaveCount(0);

    await page.getByRole('button', { name: 'Continue to publish' }).click();
    await expect.element(publishScreen.options()).toBeVisible();
    await expect(publishScreen.firstNameReminder()).toHaveCount(0);
  });

  it.each(['submitted', 'failed'])(
    'leaves out a %s earlier send while member signup is off',
    async (emailStatus) => {
      publishChrome([WEEKLY]);
      fakeTiers([]);
      fakeLabels([]);
      fakeSavableDraft({
        email: { id: 'email-1', status: emailStatus, email_count: 20, opened_count: 0 },
      });
      await renderAdminApp(`/editor/post/${POST_ID}`, emailSite({ members_signup_access: 'none' }));

      await editorScreen.publishButton().click();
      await expect
        .element(publishScreen.setting('publish-type'))
        .toMatchTextContent('Publish on site');

      await expect(publishScreen.alreadySent()).toHaveCount(0);
    },
  );

  it('previews the web post, then the email for the post’s newsletter, and sends a test', async () => {
    publishChrome([WEEKLY, MONTHLY]);
    fakeTiers([]);
    fakeSavableDraft({
      newsletter: { id: MONTHLY.id, slug: MONTHLY.slug, name: MONTHLY.name, status: 'active' },
    });
    // Only the preview's renders carry a query; the email size check reads the bare path.
    const emailPreviewApi = fakeAdminEndpoint('GET', /^\/email_previews\/posts\/[^/]+\/\?/, {
      email_previews: [
        { subject: 'Hello from React', html: '<p>Email body</p>', plaintext: 'Email body' },
      ],
    });
    const testSendApi = fakeAdminEndpoint('POST', /^\/email_previews\/posts\//, null, {
      status: 204,
    });
    await renderAdminApp(`/editor/post/${POST_ID}`, emailSite());

    await editorScreen.previewButton().click();
    await expect
      .element(previewScreen.browserFrame())
      .toHaveAttribute('src', `${SITE_URL}/p/${POST_UUID}/?member_status=free`);

    await previewScreen.emailTab().click();
    await expect.element(previewScreen.emailFrame()).toBeVisible();
    await expect.element(previewScreen.newsletterSelect()).toMatchTextContent('Monthly roundup');
    await expect
      .poll(() => emailPreviewApi.lastRequest?.url)
      .toContain(`/email_previews/posts/${POST_ID}/`);
    expect(emailPreviewApi.lastRequest?.url).toContain('newsletter=monthly-roundup');

    await previewScreen.testEmailButton().click();
    await expect.element(previewScreen.testEmailInput()).toHaveValue(String(CURRENT_USER.email));
    await previewScreen.sendTestEmailButton().click();

    await expect
      .poll(() => testSendApi.lastRequest?.body)
      .toEqual({
        emails: [String(CURRENT_USER.email)],
        newsletter: 'monthly-roundup',
        member_status: 'free',
      });
  });

  it('previews the email for the newsletter picked in the publish flow', async () => {
    publishChrome([WEEKLY, MONTHLY]);
    fakeTiers([]);
    fakeLabels([]);
    fakeSavableDraft();
    const emailPreviewApi = fakeAdminEndpoint('GET', /^\/email_previews\/posts\/[^/]+\/\?/, {
      email_previews: [
        { subject: 'Hello from React', html: '<p>Email body</p>', plaintext: 'Email body' },
      ],
    });
    await renderAdminApp(`/editor/post/${POST_ID}`, emailSite());

    await expect.element(editorScreen.publishButton()).toBeEnabled();
    await editorScreen.publishButton().click();
    await publishScreen.setting('email-recipients').click();
    await publishScreen.newsletterSelect().click();
    await page.getByRole('option', { name: /^Monthly roundup/ }).click();
    await publishScreen.previewButton().click();
    await previewScreen.emailTab().click();

    await expect.element(previewScreen.newsletterSelect()).toMatchTextContent('Monthly roundup');
    await expect
      .poll(() => emailPreviewApi.lastRequest?.url)
      .toContain('newsletter=monthly-roundup');

    // A preview opened from the header, outside the flow, starts on the newsletter
    // the draft remembers from the flow.
    await previewScreen.closeButton().click();
    await expect(publishScreen.root()).toHaveCount(0);
    await editorScreen.previewButton().click();
    await expect.element(previewScreen.newsletterSelect()).toMatchTextContent('Monthly roundup');
    await expect
      .poll(() => emailPreviewApi.lastRequest?.url)
      .toContain('newsletter=monthly-roundup');
  });

  it('previews the publish flow’s newsletter over one picked in an earlier preview', async () => {
    publishChrome([WEEKLY, MONTHLY, DAILY]);
    fakeTiers([]);
    fakeLabels([]);
    fakeSavableDraft();
    const emailPreviewApi = fakeAdminEndpoint('GET', /^\/email_previews\/posts\/[^/]+\/\?/, {
      email_previews: [
        { subject: 'Hello from React', html: '<p>Email body</p>', plaintext: 'Email body' },
      ],
    });
    await renderAdminApp(`/editor/post/${POST_ID}`, emailSite());

    await editorScreen.previewButton().click();
    await previewScreen.emailTab().click();
    await previewScreen.newsletterSelect().click();
    await previewScreen.option('Monthly roundup').click();
    await expect
      .poll(() => emailPreviewApi.lastRequest?.url)
      .toContain('newsletter=monthly-roundup');
    await previewScreen.closeButton().click();

    await expect.element(editorScreen.publishButton()).toBeEnabled();
    await editorScreen.publishButton().click();
    await publishScreen.setting('email-recipients').click();
    await publishScreen.newsletterSelect().click();
    await page.getByRole('option', { name: /^Daily brief/ }).click();
    await publishScreen.previewButton().click();
    await previewScreen.emailTab().click();

    await expect.element(previewScreen.newsletterSelect()).toMatchTextContent('Daily brief');
    await expect.poll(() => emailPreviewApi.lastRequest?.url).toContain('newsletter=daily-brief');
  });

  it.each([
    ['on a self-hosted site', null, 'news@example.com'],
    ['with managed email', { enabled: true }, 'default@example.com'],
    [
      'with managed email and a sending domain',
      { enabled: true, sendingDomain: 'example.com' },
      'news@example.com',
    ],
    [
      'with managed email and a sender off the sending domain',
      { enabled: true, sendingDomain: 'example.org' },
      'default@example.com',
    ],
  ])(
    'previews the email from the address it is sent from %s',
    async (_site, managedEmail, from) => {
      publishChrome([
        newsletter({
          slug: 'weekly',
          name: 'Weekly',
          status: 'active',
          sender_email: 'news@example.com',
        }),
      ]);
      fakeTiers([]);
      fakeSavableDraft();
      const config = configResponse();
      if (managedEmail) {
        config.config.hostSettings = { managedEmail };
      }
      const site = emailSite();
      await renderAdminApp(`/editor/post/${POST_ID}`, {
        ...site,
        boot: { ...site.boot, browseConfig: { response: config } },
      });

      await editorScreen.previewButton().click();
      await previewScreen.emailTab().click();

      await expect.element(previewScreen.emailFrom()).toMatchTextContent(`Weekly <${from}>`);
    },
  );

  it('asks for the password when a test send finds the session expired, then sends it', async () => {
    publishChrome([WEEKLY]);
    fakeTiers([]);
    fakeSavableDraft();
    const expiredSendApi = fakeAdminEndpoint('POST', /^\/email_previews\/posts\//, SESSION_GONE, {
      status: 401,
    });
    const sessionApi = fakeAdminEndpoint('POST', '/session/', () => 'Created', { status: 201 });
    await renderAdminApp(`/editor/post/${POST_ID}`, emailSite());

    await sendTestFromPreview();

    await expect.element(editorScreen.reauthDialog()).toMatchTextContent('Are you still here?');
    expect(expiredSendApi.requests).toHaveLength(1);

    // Declared after the expired fake, so it answers the send held behind the sign-in.
    const testSendApi = fakeAdminEndpoint('POST', /^\/email_previews\/posts\//, null, {
      status: 204,
    });
    await editorScreen.reauthPassword().fill(PASSWORD);
    await editorScreen.reauthSignIn().click();

    await expect(editorScreen.reauthDialog()).toHaveCount(0);
    expect(sessionApi.lastRequest?.body).toEqual({
      username: String(CURRENT_USER.email),
      password: PASSWORD,
    });
    await expect.poll(() => testSendApi.requests.length).toBe(1);
    await expect
      .element(previewScreen.toastWithText(`Test email sent to ${String(CURRENT_USER.email)}`))
      .toBeVisible();
    await expect.element(previewScreen.modal()).toBeVisible();
    expect(currentRoute()).toBe(`/editor/post/${POST_ID}`);
  });

  it.each(['Cancel', 'Escape'])(
    'says the session expired beneath Send when the sign-in is abandoned with %s',
    async (abandonWith) => {
      publishChrome([WEEKLY]);
      fakeTiers([]);
      fakeSavableDraft();
      const testSendApi = fakeAdminEndpoint('POST', /^\/email_previews\/posts\//, SESSION_GONE, {
        status: 401,
      });
      await renderAdminApp(`/editor/post/${POST_ID}`, emailSite());

      await sendTestFromPreview();
      await expect.element(editorScreen.reauthDialog()).toBeVisible();
      if (abandonWith === 'Cancel') {
        await editorScreen.cancelReauth().click();
      } else {
        await userEvent.keyboard('{Escape}');
      }

      await expect(editorScreen.reauthDialog()).toHaveCount(0);
      await expect
        .element(previewScreen.testEmailError())
        .toMatchTextContent('Your session expired. Send again to sign in.');
      await expect.element(previewScreen.modal()).toBeVisible();

      // Sending again is the way back in.
      await previewScreen.sendTestEmailButton().click();

      await expect.element(editorScreen.reauthDialog()).toBeVisible();
      expect(testSendApi.requests).toHaveLength(2);
    },
  );

  it('asks for the password when the test popover closed while the expired send was out', async () => {
    publishChrome([WEEKLY]);
    fakeTiers([]);
    fakeSavableDraft();
    const answered = deferred<void>();
    fakeAdminEndpoint(
      'POST',
      /^\/email_previews\/posts\//,
      async () => {
        await answered.promise;
        return SESSION_GONE;
      },
      { status: 401 },
    );
    await renderAdminApp(`/editor/post/${POST_ID}`, emailSite());

    await sendTestFromPreview();
    await userEvent.keyboard('{Escape}');
    await expect(previewScreen.testEmailInput()).toHaveCount(0);
    answered.resolve();

    await expect.element(editorScreen.reauthDialog()).toMatchTextContent('Are you still here?');
  });
});
