import type { APIRequestContext } from '@playwright/test';

/** The IDs of the notices Ghost returns to the signed-in user, which leaves out those they closed. */
export async function storedNoticeIds(request: APIRequestContext): Promise<string[]> {
  const response = await request.get('/ghost/api/admin/notifications/');
  const { notifications } = (await response.json()) as { notifications: { id: string }[] };
  return notifications.map(({ id }) => id);
}
