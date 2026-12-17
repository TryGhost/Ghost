import { useMemo } from 'react';
import { useListSelection } from '@/shared/use-list-selection';
import { getPostSelectionFilter } from '@/posts/list/post-selection-filter';

export function usePostSelection({
  allFilter,
  ...options
}: {
  orderedIds: string[];
  allFilter: string;
  enabled: boolean;
  suspended?: boolean;
}) {
  const selection = useListSelection({ ...options, scope: allFilter, selectAll: 'filtered' });
  const filter = useMemo(
    () => getPostSelectionFilter(selection.state, allFilter),
    [selection.state, allFilter],
  );
  return { ...selection, filter };
}
