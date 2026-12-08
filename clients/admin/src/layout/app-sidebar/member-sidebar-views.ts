import { useLocation } from '@tryghost/admin-x-framework';
import {
  useInvalidateSegments,
  useReorderSegments,
} from '@tryghost/admin-x-framework/api/segments';
import { useFeatureFlag, useHandleError } from '@tryghost/admin-x-framework/hooks';
import { useMemo } from 'react';
import { isSameFilter } from '@/shared/filters';
import { segmentPath, useMemberViews } from '@/members/api';
import { ORDER_NOT_SAVED_MESSAGE, useSavedViewOrder } from './hooks/use-saved-view-order';
import { type NavSavedView } from './nav-saved-views';

function getMemberViewUrl(filter: string) {
  return `members?${new URLSearchParams({ filter }).toString()}`;
}

function isMemberViewActive(pathname: string, currentSearch: string, filter: string) {
  if (pathname !== '/members') {
    return false;
  }

  const applied = new URLSearchParams(currentSearch).get('filter');
  return applied !== null && isSameFilter(applied, filter);
}

export interface MemberSidebarView extends NavSavedView {
  id: string;
}

export function useMemberSidebarViews() {
  const location = useLocation();
  const memberViews = useMemberViews();
  const segmentsEnabled = useFeatureFlag('memberSegments');

  return useMemo<MemberSidebarView[]>(() => {
    return memberViews.map((view) => {
      const pathOfSegment = segmentsEnabled ? segmentPath(view.slug) : null;

      return {
        id: view.id,
        key: view.id,
        name: view.name,
        to: pathOfSegment ? pathOfSegment.slice(1) : getMemberViewUrl(view.filter),
        isActive: pathOfSegment
          ? location.pathname === pathOfSegment
          : isMemberViewActive(location.pathname, location.search, view.filter),
      };
    });
  }, [location.pathname, location.search, memberViews, segmentsEnabled]);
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
