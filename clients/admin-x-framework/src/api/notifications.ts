import { createMutation, createQuery } from '../utils/api/hooks';

export type ServerNotification = {
  id: string;
  type: string;
  status: string;
  message: string;
  // Older Ghost returns the update check's 0 or 1 as sent.
  custom?: boolean | number;
  dismissible?: boolean;
  location?: string;
};

export interface NotificationsResponseType {
  notifications: ServerNotification[];
}

const dataType = 'NotificationsResponseType';

export const useBrowseNotifications = createQuery<NotificationsResponseType>({
  dataType,
  path: '/notifications/',
  permissions: ['Owner', 'Administrator', 'Editor', 'Super Editor'],
});

export const useDeleteNotification = createMutation<void, string>({
  method: 'DELETE',
  path: (id) => `/notifications/${id}/`,
  // Ghost stops listing a closed notice, so another notice for its location can show.
  invalidateQueries: { dataType },
});
