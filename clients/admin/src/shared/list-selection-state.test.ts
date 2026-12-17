import { describe, expect, it } from 'vitest';
import {
  getListSelectionCount,
  initialListSelection,
  isRowSelected,
  isSingleRowSelected,
  listSelectionReducer,
  type ListSelectionAction,
  type ListSelectionState,
} from './list-selection-state';

/**
 * Selection semantics.
 *
 * The load-bearing idea: after Select All the selection is *inverted*, and
 * `selectedIds` flips meaning from "the chosen rows" to "the rows taken out".
 * Every operation has to read correctly in both modes, and most of the bugs
 * available here are a branch that only considered one of them.
 */

const ids = ['a', 'b', 'c', 'd', 'e'];

function run(
  actions: ListSelectionAction[],
  from: ListSelectionState = initialListSelection,
): ListSelectionState {
  return actions.reduce(listSelectionReducer, from);
}

const selected = (state: ListSelectionState) => ids.filter((id) => isRowSelected(state, id));

describe('listSelectionReducer', () => {
  it('limits table select-all to loaded rows and toggles them off on repeat', () => {
    const action: ListSelectionAction = { type: 'selectLoaded', ids: ['a', 'b'] };
    const state = run([action]);
    expect(selected(state)).toEqual(['a', 'b']);
    expect(selected(run([action], state))).toEqual([]);
  });

  it('only prunes a background action’s original selection', () => {
    const original = run([{ type: 'selectLoaded', ids: ['a', 'b'] }]);
    const finish: ListSelectionAction = {
      type: 'keepOnly',
      ids: new Set(['b']),
      startedWith: original.selectedIds,
    };
    const pruned = run([finish], original);
    expect(selected(pruned)).toEqual(['b']);
    const changed = run([{ type: 'clear' }, { type: 'toggle', id: 'c' }], original);
    expect(run([finish], changed)).toBe(changed);
  });

  describe('toggle', () => {
    it('selects an unselected row', () => {
      expect(selected(run([{ type: 'toggle', id: 'b' }]))).toEqual(['b']);
    });

    it('deselects a selected row', () => {
      expect(
        selected(
          run([
            { type: 'toggle', id: 'b' },
            { type: 'toggle', id: 'b' },
          ]),
        ),
      ).toEqual([]);
    });

    it('anchors the next shift-click on the row just toggled', () => {
      expect(run([{ type: 'toggle', id: 'b' }]).lastSelectedId).toBe('b');
    });

    // Otherwise a shift-click after deselecting would range from a row the
    // user just took out of the selection.
    it('drops the anchor when the anchored row is deselected', () => {
      expect(
        run([
          { type: 'toggle', id: 'b' },
          { type: 'toggle', id: 'b' },
        ]).lastSelectedId,
      ).toBeNull();
    });

    // The anchor clears only when the row being deselected *is* the
    // anchor; deselecting any other row leaves it where it was. Moving the
    // anchor onto a just-deselected row would make the next shift-click
    // range from somewhere the user did not choose.
    it('leaves the anchor alone when a different row is deselected', () => {
      const state = run([
        { type: 'toggle', id: 'c' },
        { type: 'toggle', id: 'a' },
        { type: 'toggle', id: 'c' },
      ]);

      expect(state.lastSelectedId).toBe('a');
    });

    it('ranges from the untouched anchor on the shift-click that follows', () => {
      const state = run([
        { type: 'toggle', id: 'c' },
        { type: 'toggle', id: 'a' },
        { type: 'toggle', id: 'c' },
        { type: 'shift', id: 'e', orderedIds: ids },
      ]);

      expect(selected(state)).toEqual(['a', 'b', 'c', 'd', 'e']);
    });

    it('takes a row out of an inverted selection', () => {
      const state = run([{ type: 'selectAll' }, { type: 'toggle', id: 'b' }]);

      expect(state.inverted).toBe(true);
      expect(selected(state)).toEqual(['a', 'c', 'd', 'e']);
    });
  });

  describe('shift', () => {
    it('falls back to a plain toggle with no anchor', () => {
      expect(selected(run([{ type: 'shift', id: 'c', orderedIds: ids }]))).toEqual(['c']);
    });

    it('selects the range from the anchor', () => {
      const state = run([
        { type: 'toggle', id: 'b' },
        { type: 'shift', id: 'd', orderedIds: ids },
      ]);

      expect(selected(state)).toEqual(['b', 'c', 'd']);
    });

    // The anchor does not move, so a second shift-click re-ranges from the
    // original click.
    it('re-ranges from the same anchor and undoes the previous range', () => {
      const state = run([
        { type: 'toggle', id: 'b' },
        { type: 'shift', id: 'e', orderedIds: ids },
        { type: 'shift', id: 'c', orderedIds: ids },
      ]);

      expect(state.lastSelectedId).toBe('b');
      expect(selected(state)).toEqual(['b', 'c']);
    });

    // A row selected by hand before the shift must survive the undo, which
    // is why the previous range is remembered rather than recomputed.
    it('leaves rows selected outside the previous range alone', () => {
      const state = run([
        { type: 'toggle', id: 'e' },
        { type: 'toggle', id: 'a' },
        { type: 'shift', id: 'c', orderedIds: ids },
        { type: 'shift', id: 'b', orderedIds: ids },
      ]);

      expect(selected(state)).toEqual(['a', 'b', 'e']);
    });

    /**
     * Inverted shift puts the range *back into* the selection rather than
     * taking it out — the opposite of what toggle does in the same mode.
     */
    it('re-selects the range when inverted', () => {
      const state = run([
        { type: 'selectAll' },
        { type: 'toggle', id: 'c' },
        { type: 'toggle', id: 'd' },
        { type: 'shift', id: 'b', orderedIds: ids },
      ]);

      // c and d were taken out; the backward range from the d anchor is
      // b, c *and* d, and inverted mode puts each of them back — so the
      // shift-click undoes both deselections and everything is selected
      // again.
      expect(selected(state)).toEqual(['a', 'b', 'c', 'd', 'e']);
    });
  });

  describe('selectAll', () => {
    it('inverts rather than enumerating, so unloaded rows are covered', () => {
      const state = run([{ type: 'selectAll' }]);

      expect(state.inverted).toBe(true);
      expect(state.selectedIds.size).toBe(0);
      expect(selected(state)).toEqual(ids);
    });

    it('toggles back off when pressed again', () => {
      expect(run([{ type: 'selectAll' }, { type: 'selectAll' }]).inverted).toBe(false);
    });

    // Select-all discards the ids, so a row deselected before it
    // doesn't come back as a row deselected after it.
    it('discards the previous selection', () => {
      const state = run([{ type: 'toggle', id: 'b' }, { type: 'selectAll' }]);

      expect(selected(state)).toEqual(ids);
      expect(state.lastSelectedId).toBeNull();
    });
  });

  describe('clear', () => {
    it('resets an ordinary selection', () => {
      expect(selected(run([{ type: 'toggle', id: 'b' }, { type: 'clear' }]))).toEqual([]);
    });

    it('resets an inverted selection rather than leaving everything selected', () => {
      const state = run([{ type: 'selectAll' }, { type: 'clear' }]);

      expect(state.inverted).toBe(false);
      expect(selected(state)).toEqual([]);
    });
  });
});

describe('getListSelectionCount', () => {
  it('counts the selected rows', () => {
    expect(getListSelectionCount(run([{ type: 'toggle', id: 'b' }]), 100)).toBe(1);
  });

  // Inverted counts against the server's total, not the rows in memory —
  // Cmd+A on a 2,000-post site reads 2,000, not the 30 that are loaded.
  it('counts everything on the server when inverted', () => {
    expect(getListSelectionCount(run([{ type: 'selectAll' }]), 2000)).toBe(2000);
  });

  it('subtracts deselected rows from the total', () => {
    const state = run([
      { type: 'selectAll' },
      { type: 'toggle', id: 'b' },
      { type: 'toggle', id: 'c' },
    ]);

    expect(getListSelectionCount(state, 2000)).toBe(1998);
  });

  // Floored at 1. The total lags behind while pages load, so the
  // subtraction can otherwise go negative and read "-3 posts selected".
  it('never reads below one while inverted', () => {
    const state = run([
      { type: 'selectAll' },
      { type: 'toggle', id: 'a' },
      { type: 'toggle', id: 'b' },
    ]);

    expect(getListSelectionCount(state, 1)).toBe(1);
  });
});

describe('isSingleRowSelected', () => {
  it('is true for exactly one row', () => {
    expect(isSingleRowSelected(run([{ type: 'toggle', id: 'b' }]))).toBe(true);
  });

  it('is false for two rows', () => {
    expect(
      isSingleRowSelected(
        run([
          { type: 'toggle', id: 'b' },
          { type: 'toggle', id: 'c' },
        ]),
      ),
    ).toBe(false);
  });

  // One *deselected* row is not one selected row — this decides whether the
  // context menu offers its single-post actions in Phase 7.
  it('is false when inverted, whatever the id count', () => {
    expect(isSingleRowSelected(run([{ type: 'selectAll' }, { type: 'toggle', id: 'b' }]))).toBe(
      false,
    );
  });
});

/**
 * Right-clicking a row that isn't selected selects just that row — but only for
 * as long as the menu is open. Radix owns the menu's open state, so this is one
 * boolean on the selection itself.
 *
 * Right-clicking a row that *is* already selected leaves the selection alone —
 * that is how you act on many rows at once.
 */
describe('transient selection', () => {
  it('replaces the selection when an unselected row is right-clicked', () => {
    const state = run([
      { type: 'toggle', id: 'a' },
      { type: 'toggle', id: 'b' },
      { type: 'contextMenu', id: 'd' },
    ]);

    expect(selected(state)).toEqual(['d']);
    expect(state.transient).toBe(true);
  });

  it('leaves an existing selection alone when one of its rows is right-clicked', () => {
    const state = run([
      { type: 'toggle', id: 'a' },
      { type: 'toggle', id: 'b' },
      { type: 'contextMenu', id: 'b' },
    ]);

    expect(selected(state)).toEqual(['a', 'b']);
    expect(state.transient).toBe(false);
  });

  it('leaves an inverted selection alone, since every row is in it', () => {
    const state = run([{ type: 'selectAll' }, { type: 'contextMenu', id: 'c' }]);

    expect(state.inverted).toBe(true);
    expect(state.transient).toBe(false);
  });

  it('drops a transient selection when the menu closes', () => {
    const state = run([{ type: 'contextMenu', id: 'd' }, { type: 'closeContextMenu' }]);

    expect(selected(state)).toEqual([]);
  });

  // The selection the user built by hand has to survive the menu closing,
  // or acting on it twice in a row would be impossible.
  it('keeps a deliberate selection when the menu closes', () => {
    const state = run([
      { type: 'toggle', id: 'a' },
      { type: 'toggle', id: 'b' },
      { type: 'contextMenu', id: 'b' },
      { type: 'closeContextMenu' },
    ]);

    expect(selected(state)).toEqual(['a', 'b']);
  });

  // Anchoring on the right-clicked row matches a plain cmd-click, so a
  // shift-click straight after the menu closes ranges from where you clicked.
  it('anchors on the row that was right-clicked', () => {
    expect(run([{ type: 'contextMenu', id: 'd' }]).lastSelectedId).toBe('d');
  });
});
