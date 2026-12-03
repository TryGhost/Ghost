import { expect, test } from '@playwright/test';
import { mockApi } from '@tryghost/admin-x-framework/test/acceptance';
import { mockInitialApiRequests } from '../utils/initial-api-requests';

test.describe('Notifications', async () => {
  test.beforeEach(async ({ page }) => {
    await mockInitialApiRequests(page);
  });

  test('A quote notification shows the quoting post and opens it', async ({ page }) => {
    const quoteId = 'https://example.com/notes/quote-1';

    await mockApi({
      page,
      requests: {
        getNotifications: {
          method: 'GET',
          path: '/v1/notifications',
          response: {
            notifications: [
              {
                id: 'notification-quote',
                type: 'quote',
                actor: {
                  id: 'actor-1',
                  name: 'Alice',
                  url: 'https://example.com/@alice',
                  handle: '@alice@example.com',
                  avatarUrl: null,
                  followedByMe: false,
                },
                post: {
                  id: quoteId,
                  type: 'note',
                  title: null,
                  content: '<p>This is worth reading</p>',
                  url: quoteId,
                  likeCount: 0,
                  likedByMe: false,
                  repostCount: 0,
                  repostedByMe: false,
                  replyCount: 0,
                  attachments: [],
                },
                inReplyTo: null,
                createdAt: '2026-06-03T10:00:00.000Z',
              },
            ],
            next: null,
          },
        },
        getNotificationsCount: {
          method: 'GET',
          path: '/v1/notifications/unread/count',
          response: {
            count: 0,
          },
        },
        getTopics: {
          method: 'GET',
          path: '/v1/topics',
          response: {
            topics: [],
          },
        },
      },
      options: { useActivityPub: true },
    });

    await page.goto('#/notifications');

    await expect(page.getByText('Alice quoted you')).toBeVisible();
    await page.getByText('This is worth reading').click();

    await expect(page).toHaveURL(new RegExp(`#/notes/${encodeURIComponent(quoteId)}$`));
  });
});
