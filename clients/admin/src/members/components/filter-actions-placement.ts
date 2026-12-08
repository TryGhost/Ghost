import { createContext, useContext } from 'react';

export type FilterActionsPlacement = 'bar' | 'sheet';

export const FilterActionsPlacementContext = createContext<FilterActionsPlacement>('bar');

export function useFilterActionsPlacement(): FilterActionsPlacement {
  return useContext(FilterActionsPlacementContext);
}
