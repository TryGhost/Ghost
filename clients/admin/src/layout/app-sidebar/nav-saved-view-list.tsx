import { formatNumber } from '@tryghost/shade/utils';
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
  const Rows = onMove ? SortableSavedViewRows : NavSavedViews;

  const folds = views.length - shownWhenFolded >= 2;

  const first = views.filter(
    (view, index) => !folds || index < shownWhenFolded || (!showAll && view.isActive),
  );
  const rest = views.filter((view) => !first.includes(view));

  const rows = (
    <>
      <Rows views={first} />
      {folds && (
        <NavMenuItem.Collapsible expanded={showAll} id={restId} onExpandedChange={setShowAll}>
          <NavMenuItem.CollapsibleMenu className="has-[[data-dragging]]:overflow-visible">
            {showAll ? <Rows views={rest} /> : <NavSavedViews views={rest} />}
          </NavMenuItem.CollapsibleMenu>
        </NavMenuItem.Collapsible>
      )}
    </>
  );

  return (
    <>
      {onMove ? (
        <SortableSavedViews sortable={showAll ? views : first} onMove={onMove}>
          {rows}
        </SortableSavedViews>
      ) : (
        rows
      )}
      {folds && (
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
