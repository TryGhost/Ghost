import { useEffect, useMemo, type MouseEventHandler } from 'react';
import { useListSelection } from './use-list-selection';

export interface TableRowSelection {
  selected: boolean;
  modifierHeld: boolean;
  onOpenChange: (open: boolean) => void;
  onMouseDownCapture: MouseEventHandler;
  onClickCapture: MouseEventHandler;
}

export function useTableSelection<T extends { id: string }>(
  rows: T[],
  { enabled, scope, suspended }: { enabled: boolean; scope: string; suspended?: boolean },
) {
  const selection = useListSelection({
    enabled,
    scope,
    orderedIds: useMemo(() => rows.map(({ id }) => id), [rows]),
    suspended,
  });
  const { keepOnly, state, isSelected } = selection;
  const selected = useMemo(() => rows.filter(({ id }) => isSelected(id)), [rows, isSelected]);

  // Virtual rows can unmount while scrolling. Only prune selection when records
  // actually leave the loaded data, e.g. after archiving a flow.
  useEffect(() => {
    if (enabled && selected.length < state.selectedIds.size) {
      keepOnly(new Set(selected.map(({ id }) => id)));
    }
  }, [enabled, keepOnly, selected, state.selectedIds.size]);

  return {
    selected,
    isSelected,
    keepOnly,
    finishBackgroundAction: (failed: Set<string>) => keepOnly(failed, state.selectedIds),
    forRow: (id: string): TableRowSelection => ({
      selected: isSelected(id),
      modifierHeld: selection.modifierHeld,
      onOpenChange: selection.getContextMenuOpenHandler(id),
      onMouseDownCapture: (event: React.MouseEvent) => selection.onRowMouseDown(event, id),
      onClickCapture: selection.onRowClick,
    }),
  };
}
