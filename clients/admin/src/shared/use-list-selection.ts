import { initialListSelection, isRowSelected, listSelectionReducer } from './list-selection-state';
import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';

/**
 * Modifier-click selection for the list.
 *
 * There are no checkboxes: cmd-click, shift-click, Cmd+A, Escape, and an
 * unmodified click anywhere clears. That means window-level handlers, which is
 * where most of the care here goes.
 */

interface UseListSelectionOptions {
  /** The rows currently on screen, in display order — shift ranges over this. */
  orderedIds: string[];
  /** Switching views or filters clears the selection. */
  scope: string;
  /** Only Posts can address unloaded rows via a server-side filter. */
  selectAll?: 'filtered' | 'loaded';
  enabled: boolean;
  /** Keep the selection while a bulk-action modal owns pointer and keyboard input. */
  suspended?: boolean;
}

/**
 * A modifier-click leaves a text selection behind across the rows it dragged
 * over, which looks broken.
 */
function clearTextSelection() {
  const selection = window.getSelection();

  if (!selection) {
    return;
  }

  if (selection.empty) {
    selection.empty();
  } else if (selection.removeAllRanges) {
    selection.removeAllRanges();
  }
}

export function useListSelection({
  orderedIds,
  scope,
  enabled,
  suspended = false,
  selectAll = 'loaded',
}: UseListSelectionOptions) {
  const [state, dispatch] = useReducer(listSelectionReducer, initialListSelection);

  /**
   * Whether a modifier is being held right now.
   * It puts the list into "select mode": the cursor stops being a pointer and
   * the rows stop behaving like links, so what a click is about to do is
   * visible before the click happens.
   *
   * Derived from the event's own modifier flags rather than tracked per key.
   * `keydown` and `keyup` both report the state *after* the event, so one
   * boolean is enough.
   */
  const [modifierHeld, setModifierHeld] = useState(false);

  // Read by the window handlers, which are registered once. Keeping these in
  // a ref rather than in the dependency list means the listeners aren't torn
  // down and rebuilt on every keystroke in the filter bar.
  const latest = useRef({ orderedIds, enabled, suspended, selectAll });
  useLayoutEffect(() => {
    latest.current = { orderedIds, enabled, suspended, selectAll };
  }, [orderedIds, enabled, suspended, selectAll]);

  /**
   * Clears the selection whenever the filter changes.
   *
   * This is not tidiness. After Cmd+A the selection is *inverted* and bounded
   * by `scope`, which is rebuilt from the URL: select all drafts, drop
   * the type filter, and the very same selection now means "every post on the
   * site". Carrying it across would hand that to a bulk delete.
   */
  const previousScope = useRef(scope);

  useEffect(() => {
    if (!enabled || previousScope.current !== scope) {
      previousScope.current = scope;
      dispatch({ type: 'clear' });
    }
  }, [scope, enabled]);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    function onKeyDown(event: KeyboardEvent) {
      // Dismissing a dialog can resume selection before this handler runs.
      // Respect the overlay's ownership of that same Escape keypress.
      if (event.defaultPrevented || !latest.current.enabled || latest.current.suspended) {
        return;
      }

      // Cmd+A belongs to whatever is being typed into.
      const target = event.target as HTMLElement | null;
      const isTyping =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target?.isContentEditable === true;

      if (
        isTyping ||
        (target instanceof Element &&
          target.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]'))
      ) {
        return;
      }

      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === 'a') {
        dispatch(
          latest.current.selectAll === 'filtered'
            ? { type: 'selectAll' }
            : { type: 'selectLoaded', ids: latest.current.orderedIds },
        );

        // Otherwise the browser selects every word on the page too.
        event.preventDefault();
        return;
      }

      if (event.key === 'Escape') {
        dispatch({ type: 'clear' });
      }
    }

    function syncModifier(event: KeyboardEvent | MouseEvent) {
      setModifierHeld(event.metaKey || event.ctrlKey || event.shiftKey);
    }

    // A keyup that never arrives — Cmd+Tab away mid-chord — would otherwise
    // leave the list stuck in select mode with nothing clickable.
    function onWindowBlur() {
      setModifierHeld(false);
    }

    function onWindowClick(event: MouseEvent) {
      // Portaled dropdowns can retarget a click outside the dialog. Preserve
      // the selection for the whole modal interaction, regardless of target.
      if (!latest.current.enabled || latest.current.suspended) {
        return;
      }

      // A click inside an open menu or dialog is not "clicking away" —
      // without this, confirming "Delete 12 posts?" would clear the very
      // selection the confirm handler is about to read.
      //
      // `alertdialog` is listed separately because Radix's AlertDialog —
      // which is exactly what a destructive confirmation uses — renders
      // that role and *not* `dialog`, so matching only `dialog` would
      // miss the one case that matters most.
      //
      // Other menus and dialogs also preserve selection for clicks inside them.
      const target = event.target as HTMLElement | null;

      if (
        target?.closest('[role="menu"], [role="dialog"], [role="alertdialog"], [role="listbox"]')
      ) {
        return;
      }

      if (!event.metaKey && !event.ctrlKey) {
        dispatch({ type: 'clear' });
      }
    }

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keydown', syncModifier);
    window.addEventListener('keyup', syncModifier);
    window.addEventListener('click', onWindowClick);
    window.addEventListener('click', syncModifier);
    window.addEventListener('blur', onWindowBlur);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keydown', syncModifier);
      window.removeEventListener('keyup', syncModifier);
      window.removeEventListener('click', onWindowClick);
      window.removeEventListener('click', syncModifier);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [enabled]);

  /**
   * Bound to each row's `mousedown` in the **capture** phase. Mousedown
   * rather than click because only mousedown can `preventDefault()` the
   * browser's own text selection; capture because it has to win against the
   * row's link before the browser starts navigating.
   */
  const onRowMouseDown = useCallback((event: ReactMouseEvent, id: string) => {
    if (!latest.current.enabled || event.button !== 0) {
      return;
    }

    // The metric links and the trailing action button opt out — a
    // cmd-click there should follow the link, not select the row.
    if ((event.target as HTMLElement).closest('[data-ignore-select]')) {
      return;
    }

    const useCtrl = event.ctrlKey || event.metaKey;

    if (useCtrl) {
      dispatch({ type: 'toggle', id });
    } else if (event.shiftKey) {
      dispatch({ type: 'shift', id, orderedIds: latest.current.orderedIds });
    } else {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    clearTextSelection();
  }, []);

  /**
   * The matching capture-phase `click`. Its whole job is to stop a modifier
   * click from navigating, and to stop it reaching the window handler that
   * would immediately clear what was just selected.
   */
  const onRowClick = useCallback((event: ReactMouseEvent) => {
    if (!latest.current.enabled) {
      return;
    }

    if ((event.target as HTMLElement).closest('[data-ignore-select]')) {
      return;
    }

    if (!event.ctrlKey && !event.metaKey && !event.shiftKey) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    clearTextSelection();
  }, []);

  /**
   * Radix owns the menu's open state: opening on an unselected row selects
   * just that row transiently, and closing drops it again.
   */
  const onContextMenuOpenChange = useCallback((open: boolean, id: string) => {
    if (!latest.current.enabled) {
      return;
    }

    dispatch(open ? { type: 'contextMenu', id } : { type: 'closeContextMenu' });
  }, []);

  /**
   * One stable handler per row id. An inline `open => handler(open, id)` in
   * the list would be a new function on every render, which defeats the
   * memoised context menu and with it the memoised row.
   */
  const openHandlers = useRef(new Map<string, (open: boolean) => void>());

  const getContextMenuOpenHandler = useCallback(
    (id: string) => {
      const existing = openHandlers.current.get(id);

      if (existing) {
        return existing;
      }

      const handler = (open: boolean) => {
        onContextMenuOpenChange(open, id);
      };

      openHandlers.current.set(id, handler);

      return handler;
    },
    [onContextMenuOpenChange],
  );

  /** Keeps only the given ids selected, after a bulk edit prunes rows. */
  const keepOnly = useCallback((ids: Set<string>, startedWith?: Set<string>) => {
    dispatch({ type: 'keepOnly', ids, startedWith });
  }, []);

  return {
    state,
    modifierHeld: enabled && modifierHeld,
    isSelected: useCallback((id: string) => enabled && isRowSelected(state, id), [enabled, state]),
    clear: useCallback(() => dispatch({ type: 'clear' }), []),
    keepOnly,
    onRowMouseDown,
    onRowClick,
    getContextMenuOpenHandler,
    enabled,
  };
}
