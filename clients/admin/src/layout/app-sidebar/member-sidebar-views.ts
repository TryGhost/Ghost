import { arrayMove } from '@dnd-kit/sortable';
import { useLocation } from '@tryghost/admin-x-framework';
import {
  useInvalidateSegments,
  useReorderSegments,
} from '@tryghost/admin-x-framework/api/segments';
import { useFeatureFlag, useHandleError } from '@tryghost/admin-x-framework/hooks';
import { useMemo, useState } from 'react';
import { isSameFilter } from '@/shared/filters';
import { segmentPath, useMemberViews } from '@/members/api';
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
        key: `${view.name}:${view.filter}`,
        name: view.name,
        to: pathOfSegment ? pathOfSegment.slice(1) : getMemberViewUrl(view.filter),
        isActive: pathOfSegment
          ? location.pathname === pathOfSegment
          : isMemberViewActive(location.pathname, location.search, view.filter),
      };
    });
  }, [location.pathname, location.search, memberViews, segmentsEnabled]);
}

const ORDER_NOT_SAVED_MESSAGE = "Couldn't save the new order";

export function useMemberViewOrder(saved: MemberSidebarView[]) {
  const { mutateAsync: reorder } = useReorderSegments();
  const invalidate = useInvalidateSegments();
  const handleError = useHandleError();
  const [drawn, setDrawn] = useState<string[] | null>(null);
  const place = (view: MemberSidebarView) => drawn?.indexOf(view.id) ?? -1;
  const views = drawn ? [...saved].sort((a, b) => place(a) - place(b)) : saved;

  const move = (key: string, overKey: string) => {
    const from = views.findIndex((view) => view.key === key);
    const to = views.findIndex((view) => view.key === overKey);
    if (from === -1 || to === -1 || from === to) {
      return;
    }

    const order = arrayMove(views, from, to).map((view) => view.id);
    setDrawn(order);
    reorder(order)
      .catch((error: unknown) => {
        handleError(error, { displayedMessage: ORDER_NOT_SAVED_MESSAGE });
        invalidate();
      })
      .finally(() => setDrawn((current) => (current === order ? null : current)));
  };

  return { views, move };
}
