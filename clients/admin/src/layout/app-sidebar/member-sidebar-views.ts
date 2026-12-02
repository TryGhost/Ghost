import { arrayMove } from '@dnd-kit/sortable';
import { useLocation } from '@tryghost/admin-x-framework';
import {
  useInvalidateSegments,
  useReorderSegments,
} from '@tryghost/admin-x-framework/api/segments';
import { useFeatureFlag, useHandleError } from '@tryghost/admin-x-framework/hooks';
import { useMemo, useState } from 'react';
import { isSameFilter } from '@/shared/filters';
import { useMemberViews } from '@/members/api';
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

function getSegmentPath(slug: string) {
  return `/members/segments/${encodeURIComponent(slug)}`;
}

export function useMemberSidebarViews() {
  const location = useLocation();
  const memberViews = useMemberViews();
  const segmentsEnabled = useFeatureFlag('memberSegments');

  return useMemo<MemberSidebarView[]>(() => {
    return memberViews.map((view) => {
      const segmentPath = segmentsEnabled ? getSegmentPath(view.slug) : null;

      return {
        id: view.id,
        key: `${view.name}:${view.filter}`,
        name: view.name,
        to: segmentPath ? segmentPath.slice(1) : getMemberViewUrl(view.filter),
        isActive: segmentPath
          ? location.pathname === segmentPath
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

  const move = (id: string, overId: string) => {
    const ids = views.map((view) => view.id);
    const from = ids.indexOf(id);
    const to = ids.indexOf(overId);
    if (from === -1 || to === -1 || from === to) {
      return;
    }

    const order = arrayMove(ids, from, to);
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
