import { cn, formatNumber } from '@tryghost/shade/utils';
import { useId } from 'react';
import { type SavedViewSection, useShowAllViews } from './hooks/use-navigation-preferences';
import { NavMenuItem } from './nav-menu-item';
import { type NavSavedView, NavSavedViews } from './nav-saved-views';
import { SortableSavedViewRows, SortableSavedViews } from './sortable-saved-views';

interface NavSavedViewListProps {
  section: SavedViewSection;
  views: NavSavedView[];
  /** How many views show while the rest are folded away. */
  shownWhenFolded: number;
  /** Moves a view to another's place. The views can be dragged only when this is given. */
  onMove?: (key: string, overKey: string) => void;
}

/** A section's saved views, with a long list folded behind a "Show N more" row. */
export function NavSavedViewList({
  section,
  views,
  shownWhenFolded,
  onMove,
}: NavSavedViewListProps) {
  const [showAll, setShowAll] = useShowAllViews(section);
  const restId = useId();
  // With nothing to put in order, dragging would only add its live region to every screen.
  const canMove = onMove !== undefined && views.length > 1;
  const Rows = canMove ? SortableSavedViewRows : NavSavedViews;

  const folds = views.length - shownWhenFolded >= 2;

  const first = views.filter(
    (view, index) => !folds || index < shownWhenFolded || (!showAll && view.isActive),
  );
  const rest = views.filter((view) => !first.includes(view));

  // A folded list shows the open view under the others, from wherever it is. A view dropped on it
  // goes to the last place that shows, and not past the fold, out of sight.
  const move = (key: string, overKey: string) => {
    if (key === overKey) {
      return;
    }
    const onOpenView = folds && first.findIndex((view) => view.key === overKey) >= shownWhenFolded;
    onMove?.(key, onOpenView ? first[shownWhenFolded - 1].key : overKey);
  };

  const rows = (
    <>
      <Rows views={first} />
      {folds && (
        <NavMenuItem.Collapsible expanded={showAll} id={restId} onExpandedChange={setShowAll}>
          {/* Rows move across the fold during a drag, so the menu doesn't cut them off. */}
          <NavMenuItem.CollapsibleMenu
            className={cn(showAll && 'group-has-[[data-dragging]]/saved-views:overflow-visible')}
            inPlace
          >
            {showAll ? <Rows views={rest} /> : <NavSavedViews views={rest} />}
          </NavMenuItem.CollapsibleMenu>
        </NavMenuItem.Collapsible>
      )}
    </>
  );

  return (
    <>
      {canMove ? (
        <SortableSavedViews sortable={showAll ? views : first} onMove={move}>
          {rows}
        </SortableSavedViews>
      ) : (
        rows
      )}
      {folds && (showAll || rest.length > 0) && (
        <NavMenuItem.SubmenuButton
          aria-controls={restId}
          aria-expanded={showAll}
          onClick={() => setShowAll(!showAll)}
        >
          <NavMenuItem.Label>
            {showAll ? 'Show less' : `Show ${formatNumber(rest.length)} more`}
          </NavMenuItem.Label>
        </NavMenuItem.SubmenuButton>
      )}
    </>
  );
}
