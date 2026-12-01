import { formatNumber } from '@tryghost/shade/utils';
import { NavMenuItem } from './nav-menu-item';
import { NavSavedViews } from './nav-saved-views';
import { useMemberSidebarViews } from './member-sidebar-views';
import { useShowAllMemberViews } from './hooks/use-navigation-preferences';

const SHOWN_WHEN_FOLDED = 5;
const REST_ID = 'member-views-rest';

export function NavMemberViews() {
  const memberViews = useMemberSidebarViews();
  const [showAll, setShowAll] = useShowAllMemberViews();

  if (memberViews.length - SHOWN_WHEN_FOLDED < 2) {
    return <NavSavedViews views={memberViews} />;
  }

  const first = memberViews.filter(
    (view, index) => index < SHOWN_WHEN_FOLDED || (!showAll && view.isActive),
  );
  const rest = memberViews.filter((view) => !first.includes(view));

  return (
    <>
      <NavSavedViews views={first} />
      <NavMenuItem.Collapsible expanded={showAll} id={REST_ID} onExpandedChange={setShowAll}>
        <NavMenuItem.CollapsibleMenu>
          <NavSavedViews views={rest} />
        </NavMenuItem.CollapsibleMenu>
      </NavMenuItem.Collapsible>
      <NavMenuItem.SubmenuButton
        aria-controls={REST_ID}
        aria-expanded={showAll}
        onClick={() => setShowAll(!showAll)}
      >
        <NavMenuItem.Label>
          {showAll ? 'Show less' : `Show ${formatNumber(rest.length)} more`}
        </NavMenuItem.Label>
      </NavMenuItem.SubmenuButton>
    </>
  );
}
