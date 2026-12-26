import { PostEditorPage } from '@/admin-pages';
import { buildLexicalParagraph, createPostFactory } from '@/data-factory';
import { expect, test } from '@/helpers/playwright';
import type { Page } from '@playwright/test';

interface SavedPost {
  id: string;
  title: string;
  lexical: string;
  status: 'draft' | 'published';
  updated_at: string;
}

async function readPost(page: Page, postId: string): Promise<SavedPost> {
  const response = await page.request.get(`/ghost/api/admin/posts/${postId}/?formats=lexical`);
  expect(response.status()).toBe(200);
  const { posts } = (await response.json()) as { posts: SavedPost[] };
  return posts[0];
}

function waitForPostWrite(page: Page, postId: string, body: string, status: number) {
  return page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' &&
      new URL(response.url()).pathname === `/ghost/api/admin/posts/${postId}/` &&
      (response.request().postData() ?? '').includes(body) &&
      response.status() === status,
  );
}

async function editBody(editor: PostEditorPage, text: string, status: SavedPost['status']) {
  await editor.appendToBody(text);
  if (status === 'published') {
    await editor.header.update();
  }
}

test.describe('Ghost Admin - Editor conflict recovery', () => {
  for (const status of ['draft', 'published'] as const) {
    test(`${status} - preserves both writers' content until a confirmed reload, then saves again`, async ({
      page,
    }) => {
      const originalBody = `Original ${status} body.`;
      const held = ' Held in this tab.';
      const mine = ' My unsaved words.';
      const theirs = ' Saved by another client.';
      const afterReload = ' Saved after accepting their version.';
      const created = await createPostFactory(page.request).create({
        title: `Conflict recovery ${status}`,
        status,
        lexical: buildLexicalParagraph(originalBody),
      });
      const editor = new PostEditorPage(page);
      await editor.gotoPost(created.id);
      await expect(editor.lexicalEditor).toContainText(originalBody);

      // The first edit takes the edit lease, so no other editor tab can write meanwhile.
      await Promise.all([
        waitForPostWrite(page, created.id, held, 200),
        editBody(editor, held, status),
      ]);
      const leased = await readPost(page, created.id);
      // updated_at is stored to the second: a write within the same second could not collide.
      await expect.poll(() => Date.now()).toBeGreaterThan(Date.parse(leased.updated_at) + 1000);

      // A client outside the lease, such as an integration, saves over this tab's copy.
      const otherSave = await page.request.put(`/ghost/api/admin/posts/${created.id}/`, {
        data: {
          posts: [
            {
              lexical: buildLexicalParagraph(originalBody + held + theirs),
              updated_at: leased.updated_at,
            },
          ],
        },
      });
      expect(otherSave.status()).toBe(200);
      const serverBeforeCollision = await readPost(page, created.id);
      expect(serverBeforeCollision.updated_at).not.toBe(leased.updated_at);
      expect(serverBeforeCollision.lexical).toContain(theirs);
      expect(serverBeforeCollision.status).toBe(status);

      const [refusedSave] = await Promise.all([
        waitForPostWrite(page, created.id, mine, 409),
        editBody(editor, mine, status),
      ]);
      const { errors } = await refusedSave.json();
      expect(errors[0]).toMatchObject({
        code: 'UPDATE_COLLISION',
        type: 'UpdateCollisionError',
      });
      await expect(editor.conflictBanner).toBeVisible();
      await expect(editor.lexicalEditor).toContainText(originalBody + held + mine);
      await expect(editor.lexicalEditor).not.toContainText(theirs);
      expect(await readPost(page, created.id)).toEqual(serverBeforeCollision);

      await editor.conflictReloadButton.click();
      await expect(editor.conflictReloadDialog).toBeVisible();
      await editor.conflictCancelReloadButton.click();
      await expect(editor.conflictReloadDialog).toBeHidden();
      await expect(editor.conflictBanner).toBeVisible();
      await expect(editor.lexicalEditor).toContainText(originalBody + held + mine);
      expect(await readPost(page, created.id)).toEqual(serverBeforeCollision);

      await editor.conflictReloadButton.click();
      await editor.conflictDiscardAndReloadButton.click();
      await expect(editor.conflictReloadDialog).toBeHidden();
      await expect(editor.conflictBanner).toBeHidden();
      await expect(editor.lexicalEditor).toContainText(originalBody + held + theirs);
      await expect(editor.lexicalEditor).not.toContainText(mine);

      const [nextSave] = await Promise.all([
        waitForPostWrite(page, created.id, afterReload, 200),
        editBody(editor, afterReload, status),
      ]);
      expect(JSON.parse(nextSave.request().postData() ?? '{}').posts[0].updated_at).toBe(
        serverBeforeCollision.updated_at,
      );
      const saved = await readPost(page, created.id);
      expect(saved.status).toBe(status);
      expect(saved.lexical).toContain(theirs);
      expect(saved.lexical).toContain(afterReload);
      expect(saved.lexical).not.toContain(mine);

      await page.reload();
      await expect(editor.lexicalEditor).toContainText(originalBody + held + theirs + afterReload);
      await expect(editor.conflictBanner).toBeHidden();
    });
  }
});
