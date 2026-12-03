import { formatNumber } from '@tryghost/shade/utils';
import { NavMenuItem } from './nav-menu-item';
import { NavSavedViews } from './nav-saved-views';
import { useMemberSidebarViews, useMemberViewOrder } from './member-sidebar-views';
import { SortableMemberViewRows, SortableMemberViews } from './sortable-member-views';
import { useCanChangeMemberViews } from '@/members/api';
import { useShowAllMemberViews } from './hooks/use-navigation-preferences';

const SHOWN_WHEN_FOLDED = 5;
const REST_ID = 'member-views-rest';

export function NavMemberViews() {
  const { views: memberViews, move } = useMemberViewOrder(useMemberSidebarViews());
  const [showAll, setShowAll] = useShowAllMemberViews();
  const canReorder = useCanChangeMemberViews();
  const Rows = canReorder ? SortableMemberViewRows : NavSavedViews;

  const folds = memberViews.length - SHOWN_WHEN_FOLDED >= 2;

  const first = memberViews.filter(
    (view, index) => index < SHOWN_WHEN_FOLDED || (!showAll && view.isActive),
  );
  const rest = memberViews.filter((view) => !first.includes(view));

  const rows = (
    <>
      <Rows views={folds ? first : memberViews} />
      {folds && (
        <NavMenuItem.Collapsible expanded={showAll} id={REST_ID} onExpandedChange={setShowAll}>
          <NavMenuItem.CollapsibleMenu className="has-[[data-dragging]]:overflow-visible">
            {showAll ? <Rows views={rest} /> : <NavSavedViews views={rest} />}
          </NavMenuItem.CollapsibleMenu>
        </NavMenuItem.Collapsible>
      )}
    </>
  );

  return (
    <>
      {canReorder ? (
        <SortableMemberViews sortable={folds && !showAll ? first : memberViews} onMove={move}>
          {rows}
        </SortableMemberViews>
      ) : (
        rows
      )}
      {folds && (
        <NavMenuItem.SubmenuButton
          aria-controls={REST_ID}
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
