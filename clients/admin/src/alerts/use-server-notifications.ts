import { useEffect, useRef, useState } from 'react';
import {
  type ServerNotification,
  useBrowseNotifications,
  useDeleteNotification,
} from '@tryghost/admin-x-framework/api/notifications';
import type { AlertsStore } from './alerts-store';

/**
 * Shows the newest notice per location. A refetch never revives one the user closed, but a
 * notice a newer one replaced comes back once the newer one is closed.
 */
export function useServerNotifications(store: AlertsStore) {
  const { data } = useBrowseNotifications({ defaultErrorHandler: false });
  const { mutate: deleteNotification } = useDeleteNotification();
  const [closedIds, setClosedIds] = useState<ReadonlySet<string>>(new Set());
  const shownByLocation = useRef(new Map<string | undefined, string>());

  useEffect(() => {
    if (!data) {
      return;
    }

    // Ghost lists notices newest first, so the newest one not closed shows for each location.
    const newestByLocation = new Map<string | undefined, ServerNotification>();
    for (const notification of data.notifications) {
      if (
        notification.custom &&
        !closedIds.has(notification.id) &&
        !newestByLocation.has(notification.location)
      ) {
        newestByLocation.set(notification.location, notification);
      }
    }

    for (const notification of newestByLocation.values()) {
      const key = notification.location;
      if (shownByLocation.current.get(key) === notification.id) {
        continue;
      }
      shownByLocation.current.set(key, notification.id);

      store.remove((alert) => alert.key === key);
      store.show({
        type: notification.type,
        message: { html: notification.message },
        key,
        dismissible: notification.dismissible !== false,
        onClose: () => {
          setClosedIds((closed) => new Set(closed).add(notification.id));
          shownByLocation.current.delete(key);
          deleteNotification(notification.id);
        },
      });
    }
  }, [closedIds, data, deleteNotification, store]);
}
