import { useLocation } from '@tryghost/admin-x-framework';
import { PageHeader } from '@tryghost/shade/patterns';
import { LucideIcon } from '@tryghost/shade/utils';

export function NewMemberButton() {
  const location = useLocation();
  const backPath =
    location.pathname === '/members' ? `${location.pathname}${location.search ?? ''}` : '/members';

  return (
    <PageHeader.ActionGroup.Primary>
      <PageHeader.Action label="New member" asChild primary>
        <a
          aria-label="New member"
          className="inline-flex items-center data-[control-shape=pill]:w-(--control-height) max-sm:data-[control-shape=pill]:px-0 sm:data-[control-shape=pill]:w-auto"
          href={`#/members/new?back=${encodeURIComponent(backPath)}`}
        >
          <LucideIcon.Plus className="stroke-2!" />
          <span className="hidden sm:inline">New member</span>
        </a>
      </PageHeader.Action>
    </PageHeader.ActionGroup.Primary>
  );
}
