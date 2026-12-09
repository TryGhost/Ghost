import { useLocation } from '@tryghost/admin-x-framework';
import {
  useInvalidateSegments,
  useReorderSegments,
} from '@tryghost/admin-x-framework/api/segments';
import { useHandleError } from '@tryghost/admin-x-framework/hooks';
import { useMemo } from 'react';
import { segmentPath, useMemberViews } from '@/members/api';
import { ORDER_NOT_SAVED_MESSAGE, useSavedViewOrder } from './hooks/use-saved-view-order';
import { type NavSavedView } from './nav-saved-views';

export interface MemberSidebarView extends NavSavedView {
  id: string;
}

export function useMemberSidebarViews() {
  const location = useLocation();
  const memberViews = useMemberViews();

  return useMemo<MemberSidebarView[]>(() => {
    return memberViews.map((view) => {
      const pathOfSegment = segmentPath(view.slug);

      return {
        id: view.id,
        key: view.id,
        name: view.name,
        to: pathOfSegment.slice(1),
        isActive: location.pathname === pathOfSegment,
      };
    });
  }, [location.pathname, memberViews]);
}

export function useMemberViewOrder(saved: MemberSidebarView[]) {
  const { mutateAsync: reorder } = useReorderSegments();
  const invalidate = useInvalidateSegments();
  const handleError = useHandleError();

  return useSavedViewOrder(saved, (views) =>
    reorder(views.map((view) => view.id)).catch((error: unknown) => {
      handleError(error, { displayedMessage: ORDER_NOT_SAVED_MESSAGE });
      invalidate();
    }),
  );
}
