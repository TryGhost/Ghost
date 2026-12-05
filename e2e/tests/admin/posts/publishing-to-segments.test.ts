import { Page } from '@playwright/test';
import { PostEditorPage, PostsPage, SegmentPage } from '@/admin-pages';
import { createMemberFactory, createSegmentFactory } from '@/data-factory';
import { expect, test } from '@/helpers/playwright';
import { usePerTestIsolation } from '@/helpers/playwright/isolation';
import type { MailgunTestService } from '@/helpers/services/mailgun';

usePerTestIsolation();

const POSTS_API = '/ghost/api/admin/posts/';

async function seedAudience(page: Page) {
  const response = await page.request.get('/ghost/api/admin/newsletters/?status=active&limit=all');
  const { newsletters } = (await response.json()) as { newsletters: { id: string }[] };
  const subscribed = newsletters.map(({ id }) => ({ id }));
  const tiersResponse = await page.request.get('/ghost/api/admin/tiers/?filter=type:paid');
  const {
    tiers: [paidTier],
  } = (await tiersResponse.json()) as { tiers: { id: string }[] };
  const members = createMemberFactory(page.request);

  await members.create({
    name: 'Vera',
    email: 'vera@example.com',
    labels: ['VIP'],
    newsletters: subscribed,
  });
  await members.create({
    name: 'Paula',
    email: 'paula@example.com',
    labels: ['Press'],
    newsletters: subscribed,
  });
  await members.create({ name: 'Otto', email: 'otto@example.com', newsletters: subscribed });
  await members.create({
    name: 'Nina',
    email: 'nina@example.com',
    labels: ['VIP'],
    newsletters: [],
  });
  await members.create({
    name: 'Carl',
    email: 'carl@example.com',
    labels: ['VIP'],
    newsletters: subscribed,
    status: 'comped',
    tiers: [{ id: paidTier.id }],
  });

  const segments = createSegmentFactory(page.request);
  await segments.create({ name: 'VIPs', filter: 'label:[vip]' });
  await segments.create({ name: 'Press desk', filter: 'label:[press]' });
  await page.reload();
}

async function recipientsOf(mailgun: MailgunTestService | undefined) {
  if (!mailgun) {
    throw new Error('Mailgun is not enabled');
  }
  const messages = await mailgun.waitForMessages(1);
  return messages.flatMap(({ to }) => to).sort();
}

async function startDraft(page: Page, title: string) {
  const postsPage = new PostsPage(page);
  await postsPage.goto();
  await postsPage.newPostButton.click();

  const editor = new PostEditorPage(page);
  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        response.url().includes(POSTS_API) &&
        response.status() === 201,
    ),
    editor.createDraft({ title, body: 'A post for some members.' }),
  ]);

  await editor.publishFlow.open();
  await expect(editor.publishFlow.optionsStep).toBeVisible();
  await editor.publishFlow.selectPublishType('publish+send');

  return { editor, postId: await editor.getPostId() };
}

async function readPost(page: Page, postId: string) {
  const response = await page.request.get(`${POSTS_API}${postId}/?include=email`);
  const {
    posts: [post],
  } = (await response.json()) as {
    posts: { email_segment: string; email: { email_count: number } | null }[];
  };
  return post;
}

test.describe('Ghost Admin - Publishing to segments', () => {
  test.use({ mailgunEnabled: true });

  test.beforeEach(async ({ page }) => {
    await seedAudience(page);
  });

  test.describe('with segments off', () => {
    test('offers no segments to send to', async ({ page }) => {
      const { editor } = await startDraft(page, `no-segments-${Date.now()}`);

      await editor.publishFlow.openRecipients();
      await editor.publishFlow.specificRecipientsCheckbox.check();
      await editor.publishFlow.recipientSearch.click();

      await expect(editor.publishFlow.recipientSearch).toHaveAttribute(
        'placeholder',
        'Search labels and tiers...',
      );
      await expect(editor.publishFlow.recipientOptions('Labels')).toContainText(['Press', 'VIP']);
      await expect(page.getByRole('option', { name: 'VIPs', exact: true })).toHaveCount(0);
      await expect(editor.publishFlow.recipientOptions('Segments')).toHaveCount(0);
    });
  });

  test.describe('with segments on', () => {
    test.use({ labs: { memberSegments: true } });

    test('lists the segments in their order and finds them by name', async ({ page }) => {
      const { editor } = await startDraft(page, `segment-list-${Date.now()}`);

      await editor.publishFlow.openRecipients();
      await editor.publishFlow.specificRecipientsCheckbox.check();
      await expect(editor.publishFlow.recipientSearch).toHaveAttribute(
        'placeholder',
        'Search tiers, segments and labels...',
      );
      await editor.publishFlow.recipientSearch.click();
      await expect(editor.publishFlow.recipientOptions('Segments')).toHaveText([
        'VIPs',
        'Press desk',
      ]);

      await editor.publishFlow.recipientSearch.fill('desk');

      await expect(editor.publishFlow.recipientOptions('Segments')).toHaveText(['Press desk']);
    });

    test('schedules an email to a segment, counting its subscribed members', async ({ page }) => {
      test.setTimeout(90000);
      const { editor, postId } = await startDraft(page, `segment-schedule-${Date.now()}`);

      await editor.publishFlow.chooseSpecificRecipients(['VIPs']);

      await expect(editor.publishFlow.specificRecipientsCheckbox).toHaveAccessibleName(
        'Specific people (2)',
      );
      await editor.publishFlow.schedule({ date: '2050-01-01' });
      await Promise.all([
        page.waitForResponse(
          (response) =>
            response.request().method() === 'PUT' &&
            response.url().includes(`${POSTS_API}${postId}/`) &&
            response.status() === 200,
        ),
        editor.publishFlow.confirm(),
      ]);
      await expect(page).toHaveURL('/ghost/#/posts');

      expect((await readPost(page, postId)).email_segment).toBe('segment:vips');

      await editor.gotoPost(postId);
      await editor.updateFlowButton.click();
      await expect(page.getByText(/published and sent to\s+2 subscribers/)).toBeVisible();
    });

    test('emails a segment together with a label to the members of either', async ({
      page,
      mailgun,
    }) => {
      test.setTimeout(90000);
      const { editor, postId } = await startDraft(page, `segment-and-label-${Date.now()}`);

      await editor.publishFlow.chooseSpecificRecipients(['VIPs', 'Press']);

      await expect(editor.publishFlow.specificRecipientsCheckbox).toHaveAccessibleName(
        'Specific people (3)',
      );
      await editor.publishFlow.confirm();
      await expect(page).toHaveURL(`/ghost/#/posts/analytics/${postId}`);

      expect(await recipientsOf(mailgun)).toEqual([
        'carl@example.com',
        'paula@example.com',
        'vera@example.com',
      ]);
      expect((await readPost(page, postId)).email_segment).toBe("segment:vips,label:'press'");
    });

    test('emails a segment together with free members to the members of either', async ({
      page,
      mailgun,
    }) => {
      test.setTimeout(90000);
      const { editor, postId } = await startDraft(page, `segment-and-free-${Date.now()}`);

      await editor.publishFlow.chooseSpecificRecipients(['VIPs'], { free: true });
      await editor.publishFlow.confirm();
      await expect(page).toHaveURL(`/ghost/#/posts/analytics/${postId}`);

      expect(await recipientsOf(mailgun)).toEqual([
        'carl@example.com',
        'otto@example.com',
        'paula@example.com',
        'vera@example.com',
      ]);
    });

    test('keeps a segment a pending email names from being deleted until the email is sent', async ({
      page,
      mailgun,
    }) => {
      test.setTimeout(150000);
      const title = `segment-in-use-${Date.now()}`;
      const { editor, postId } = await startDraft(page, title);
      await editor.publishFlow.chooseSpecificRecipients(['VIPs']);
      await editor.publishFlow.schedule({ date: '2050-01-01' });
      await editor.publishFlow.confirm();
      await expect(page).toHaveURL('/ghost/#/posts');

      const segmentPage = new SegmentPage(page, 'vips');
      await segmentPage.goto();
      await segmentPage.openDeleteDialog();

      await expect(
        segmentPage.deleteDialog.getByRole('heading', { name: '“VIPs” is in use' }),
      ).toBeVisible();
      await expect(segmentPage.deleteDialog).toContainText(
        `It can’t be deleted while it’s used in the scheduled post ${title}.`,
      );
      await expect(
        segmentPage.deleteDialog.getByRole('button', { name: 'Delete segment' }),
      ).toHaveCount(0);

      await segmentPage.deleteDialog.getByRole('link', { name: title }).click();
      await expect(page).toHaveURL(`/ghost/#/editor/post/${postId}`);
      await editor.revertToDraft();
      await expect(editor.postStatus).toContainText('Draft');
      await editor.publishFlow.open();
      await editor.publishFlow.selectPublishType('publish+send');
      await editor.publishFlow.chooseSpecificRecipients(['VIPs']);
      await editor.publishFlow.confirm();
      expect(await recipientsOf(mailgun)).toEqual(['carl@example.com', 'vera@example.com']);

      await segmentPage.goto();
      await segmentPage.openDeleteDialog();
      await segmentPage.deleteDialog.getByRole('button', { name: 'Delete segment' }).click();

      await expect.poll(() => segmentPage.getHashRoute().path).toBe('/members');
    });

    test('names the scheduled post that follows a change to its segment', async ({ page }) => {
      test.setTimeout(90000);
      const title = `segment-follows-${Date.now()}`;
      const { editor, postId } = await startDraft(page, title);
      await editor.publishFlow.chooseSpecificRecipients(['VIPs']);
      await editor.publishFlow.schedule({ date: '2050-01-01' });
      await editor.publishFlow.confirm();
      await expect(page).toHaveURL('/ghost/#/posts');

      const segmentPage = new SegmentPage(page, 'vips');
      await segmentPage.goto();
      await segmentPage.addFilter('Name', 'Vera');
      await expect(segmentPage.memberNames).toHaveText(['Vera']);
      await segmentPage.openUpdateDialog();

      await expect(segmentPage.updateDialog).toContainText(
        `It’s used in the scheduled post ${title}, which will follow the change.`,
      );
      await expect(segmentPage.updateDialog.getByRole('link', { name: title })).toHaveAttribute(
        'href',
        new RegExp(`/editor/post/${postId}$`),
      );

      await segmentPage.updateDialog.getByRole('button', { name: 'Update segment' }).click();
      await expect(segmentPage.updateDialog).toBeHidden();
      await page.reload();
      await expect(segmentPage.getFilterItem('Name').getByRole('textbox')).toHaveValue('Vera');
    });
  });
});
