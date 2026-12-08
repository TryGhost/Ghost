import { arrayMove } from '@dnd-kit/sortable';
import { useState } from 'react';
import { type NavSavedView } from '@/layout/app-sidebar/nav-saved-views';

export const ORDER_NOT_SAVED_MESSAGE = "Couldn't save the new order";

/**
 * A section's saved views, in the order they were dropped in until it is saved. `save` reports its
 * own failure, after which the views are back in the order they had.
 */
export function useSavedViewOrder<View extends NavSavedView>(
  saved: View[],
  save: (views: View[]) => Promise<unknown>,
) {
  const [drawn, setDrawn] = useState<string[] | null>(null);
  // A view added since the drop goes after the others, as it does once it is saved.
  const place = (view: View, order: string[]) =>
    order.includes(view.key) ? order.indexOf(view.key) : order.length;
  const views = drawn ? [...saved].sort((a, b) => place(a, drawn) - place(b, drawn)) : saved;

  const move = (key: string, overKey: string) => {
    const from = views.findIndex((view) => view.key === key);
    const to = views.findIndex((view) => view.key === overKey);
    if (from === -1 || to === -1 || from === to) {
      return;
    }

    const moved = arrayMove(views, from, to);
    const order = moved.map((view) => view.key);
    setDrawn(order);
    void save(moved).finally(() => setDrawn((current) => (current === order ? null : current)));
  };

  return { views, move };
}
