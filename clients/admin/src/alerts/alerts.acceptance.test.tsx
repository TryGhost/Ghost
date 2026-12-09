import { describe, expect, it } from 'vitest';
import type { ServerNotification } from '@tryghost/admin-x-framework/api/notifications';
import {
  currentUserResponse,
  fakeAdminEndpoint,
  fakePosts,
  fakePostsListScreen,
  fakeTags,
  renderAdminApp,
  staffRole,
} from '@test-utils/acceptance';
import { sidebarScreen } from '@/layout/sidebar.screen';
import { tagsScreen } from '@/tags/tags.screen';
import { alertsScreen } from './alerts.screen';

function serverNotification(overrides: Partial<ServerNotification>): ServerNotification {
  return {
    id: 'notification-id',
    type: 'info',
    status: 'alert',
    message: 'Notice',
    custom: true,
    dismissible: true,
    location: 'bottom',
    ...overrides,
  };
}

async function renderWithNotifications(notifications: ServerNotification[]) {
  fakeTags([]);
  await renderAdminApp('/tags', {
    boot: { browseNotifications: { response: { notifications } } },
  });
}

const upgradeRequiredText =
  'Ghost has been upgraded, please copy any unsaved data and refresh the page to continue.';

const versionMismatchBody = {
  errors: [
    { type: 'VersionMismatchError', message: 'Client request for v5 does not match server v6' },
  ],
};

/** Holds the tags request until `respond()`, then answers with a version mismatch. */
function fakeTagsVersionMismatchOnCue() {
  let respond!: () => void;
  const cue = new Promise<void>((resolve) => {
    respond = resolve;
  });
  fakeAdminEndpoint('GET', /^\/tags\//, async () => {
    await cue;
    return Response.json(versionMismatchBody, { status: 400 });
  });
  return { respond };
}

describe('Server notifications', () => {
  it('shows custom notices as alerts with their markup', async () => {
    await renderWithNotifications([
      serverNotification({
        id: 'security',
        type: 'warn',
        message: 'A security update is available. <a href="https://ghost.org/">Learn more</a>',
      }),
    ]);

    await expect
      .element(alertsScreen.alert(/security update is available/))
      .toMatchTextContent('A security update is available. Learn more');
    await expect
      .element(alertsScreen.alert(/security update/).getByRole('link', { name: 'Learn more' }))
      .toHaveAttribute('href', 'https://ghost.org/');
  });

  it('shows only the newest custom notice per location and skips the rest', async () => {
    // Ghost lists notices newest first.
    await renderWithNotifications([
      serverNotification({ id: 'newer', message: 'Newer notice' }),
      serverNotification({ id: 'older', message: 'Older notice' }),
      serverNotification({ id: 'top', message: 'Top notice', location: 'top' }),
      serverNotification({ id: 'upgrade', message: 'Upgrade notice', custom: false }),
    ]);

    await expect.element(alertsScreen.alert('Newer notice')).toBeVisible();
    await expect.element(alertsScreen.alert('Top notice')).toBeVisible();
    await expect(alertsScreen.alerts()).toHaveCount(2);
  });

  it('deletes a notice when it is closed, marking it seen', async () => {
    const deleteApi = fakeAdminEndpoint('DELETE', '/notifications/security/', null);
    await renderWithNotifications([
      serverNotification({ id: 'security', message: 'Security notice' }),
    ]);

    await alertsScreen.closeButton('Security notice').click();

    await expect.element(alertsScreen.alert('Security notice')).not.toBeInTheDocument();
    await expect.poll(() => deleteApi.requests.length).toBe(1);
  });

  it('shows the next notice for a location once the newest is closed', async () => {
    const older = serverNotification({ id: 'older', message: 'Older notice' });
    fakeAdminEndpoint('DELETE', '/notifications/newer/', () => {
      // Ghost no longer lists a notice the user closed.
      fakeAdminEndpoint('GET', /^\/notifications\//, { notifications: [older] });
      return null;
    });
    await renderWithNotifications([
      serverNotification({ id: 'newer', message: 'Newer notice' }),
      older,
    ]);
    await expect.element(alertsScreen.alert('Older notice')).not.toBeInTheDocument();

    await alertsScreen.closeButton('Newer notice').click();

    await expect.element(alertsScreen.alert('Older notice')).toBeVisible();
    await expect(alertsScreen.alerts()).toHaveCount(1);
  });

  it('shows the next notice once the newest is closed, even while Ghost still lists it', async () => {
    const newer = serverNotification({ id: 'newer', message: 'Newer notice' });
    const older = serverNotification({ id: 'older', message: 'Older notice' });
    // As if the refetch raced the delete, or the delete failed.
    fakeAdminEndpoint('DELETE', '/notifications/newer/', () => {
      fakeAdminEndpoint('GET', /^\/notifications\//, { notifications: [newer, older] });
      return null;
    });
    await renderWithNotifications([newer, older]);

    await alertsScreen.closeButton('Newer notice').click();

    await expect.element(alertsScreen.alert('Older notice')).toBeVisible();
    await expect(alertsScreen.alerts()).toHaveCount(1);
  });

  it('shows a notice again once the newer one that replaced it is closed', async () => {
    const critical = serverNotification({
      id: 'critical',
      type: 'error',
      dismissible: false,
      message: 'Update Ghost now',
    });
    const newer = serverNotification({ id: 'newer', message: 'Newer notice' });
    fakeAdminEndpoint('DELETE', '/notifications/newer/', () => {
      fakeAdminEndpoint('GET', /^\/notifications\//, { notifications: [critical] });
      return null;
    });
    fakeTags([]);
    const { queryClient } = await renderAdminApp('/tags', {
      boot: { browseNotifications: { response: { notifications: [critical] } } },
    });
    await expect.element(alertsScreen.alert(/Update Ghost now/)).toBeVisible();

    // Another view, such as Settings → About, refetches notices once the cache is stale.
    fakeAdminEndpoint('GET', /^\/notifications\//, { notifications: [newer, critical] });
    await queryClient.refetchQueries({ queryKey: ['NotificationsResponseType'] });
    await expect.element(alertsScreen.alert(/Update Ghost now/)).not.toBeInTheDocument();

    await alertsScreen.closeButton('Newer notice').click();

    await expect.element(alertsScreen.alert(/Update Ghost now/)).toBeVisible();
    await expect(alertsScreen.alerts()).toHaveCount(1);
  });

  it('keeps a closed notice closed when a refetch returns it unchanged', async () => {
    fakeAdminEndpoint('DELETE', '/notifications/security/', null);
    const notice = serverNotification({ id: 'security', message: 'Security notice' });
    fakeTags([]);
    const { queryClient } = await renderAdminApp('/tags', {
      boot: { browseNotifications: { response: { notifications: [notice] } } },
    });
    await alertsScreen.closeButton('Security notice').click();

    // As if the refetch raced the delete.
    fakeAdminEndpoint('GET', /^\/notifications\//, { notifications: [notice] });
    await queryClient.refetchQueries({ queryKey: ['NotificationsResponseType'] });

    await expect.element(alertsScreen.alert('Security notice')).not.toBeInTheDocument();
  });

  it('shows a critical alert as urgent, without a close button when it cannot be dismissed', async () => {
    await renderWithNotifications([
      serverNotification({
        id: 'advisory',
        type: 'error',
        dismissible: false,
        message: 'Update Ghost now. <a href="https://ghost.org/">Read the advisory</a>',
      }),
    ]);

    const advisory = alertsScreen.alert(/Update Ghost now/);
    await expect.element(advisory).toHaveAttribute('role', 'alert');
    await expect.element(advisory).toHaveClass('bg-destructive');
    await expect.element(advisory).toHaveTextContent('Update Ghost now. Read the advisory');
    await expect.element(alertsScreen.closeButton(/Update Ghost now/)).not.toBeInTheDocument();
  });

  it('shows the newest of two critical alerts that cannot be dismissed', async () => {
    await renderWithNotifications([
      serverNotification({
        id: 'newer',
        type: 'error',
        dismissible: false,
        message: 'Newer advisory',
      }),
      serverNotification({
        id: 'older',
        type: 'error',
        dismissible: false,
        message: 'Older advisory',
      }),
    ]);

    await expect.element(alertsScreen.alert('Newer advisory')).toBeVisible();
    await expect(alertsScreen.alerts()).toHaveCount(1);
  });

  it('keeps the close button on a critical alert that can be dismissed', async () => {
    await renderWithNotifications([
      serverNotification({ id: 'advisory', type: 'error', message: 'Update Ghost now.' }),
    ]);

    await expect.element(alertsScreen.closeButton('Update Ghost now.')).toBeVisible();
  });

  it('never loads notices for authors', async () => {
    const notificationsApi = fakeAdminEndpoint('GET', '/notifications/', {
      notifications: [serverNotification({ message: 'Security notice' })],
    });
    const me = currentUserResponse();
    me.users[0].roles = [staffRole({ name: 'Author' })];
    fakePostsListScreen();
    fakePosts([]);
    await renderAdminApp('/posts', { boot: { browseMe: { response: me } } });

    // The sidebar waits for the current user, whose role gates the request.
    await expect.element(sidebarScreen.shellNav()).toBeVisible();
    await expect(alertsScreen.alerts()).toHaveCount(0);
    expect(notificationsApi.requests).toHaveLength(0);
  });
});

describe('Upgrade status alerts', () => {
  it('shows the upgrade alert once per page load when requests reach an upgraded Ghost', async () => {
    const tagsApi = fakeTagsVersionMismatchOnCue();
    await renderAdminApp('/tags', {
      boot: { browseNotifications: { response: versionMismatchBody, responseStatus: 400 } },
    });

    await expect.element(alertsScreen.alert(upgradeRequiredText)).toBeVisible();
    await alertsScreen.closeButton(upgradeRequiredText).click();
    await expect.element(alertsScreen.alert(upgradeRequiredText)).not.toBeInTheDocument();

    tagsApi.respond();

    await expect.element(tagsScreen.errorHeading()).toBeVisible();
    await expect(alertsScreen.alerts()).toHaveCount(0);
  });
});
