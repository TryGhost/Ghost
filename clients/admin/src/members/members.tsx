import React from 'react';
import { LoadingIndicator } from '@tryghost/shade/components';
import { PageHeader, useMobileFilters } from '@tryghost/shade/patterns';
import { Box, Container } from '@tryghost/shade/primitives';
import { ListPage } from '@tryghost/shade/page-templates';
import { cn } from '@tryghost/shade/utils';
import { useNavigate, useSearchParams } from '@tryghost/admin-x-framework';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import ManageViewPopover from './components/manage-view-popover';
import { ClearFiltersButton } from './components/members-filters';
import MembersEmptyState from './components/members-empty-state';
import MembersHelpCards from './components/members-help-cards';
import {
  BulkMemberItems,
  ExportMembersItem,
  ImportMembersItem,
  MembersMenu,
} from './components/members-menu';
import { ImportMembersDialog } from './components/import-members-dialog';
import { NewMemberButton } from './components/new-member-button';
import { useMembersFilterState } from './hooks/use-members-filter-state';
import {
  type MembersPageSettings,
  useMembersPageSettings,
} from './hooks/use-members-page-settings';
import {
  useActiveMemberView,
  useCanChangeMemberViews,
  useMemberViews,
} from './hooks/use-member-views';
import { SaveSegmentPopover } from './segments/save-segment-popover';
import { segmentPath } from './segments/segment-path';
import {
  MembersCount,
  MembersFilterBar,
  MembersFilterButton,
  MembersMobileSearchRow,
  MembersResults,
  MembersScreen,
  MembersSearch,
  MembersSubscriptionsBanner,
  NoMatchingMembers,
} from './members-screen';
import { useMembersScreen } from './members-screen-context';

const MEMBERS_HELP_CARDS_LIMIT = 6;

export function MembersLoading({ children }: { children: React.ReactNode }) {
  return (
    <Box className="size-full">
      <Container className="relative flex h-full flex-col" size="page">
        <ListPage>
          <ListPage.Header className="py-4 in-data-[admin7-mobile=true]:max-sm:pt-5! sidebar:py-6">
            <PageHeader blurredBackground={false} sticky={false}>
              <PageHeader.Left>{children}</PageHeader.Left>
            </PageHeader>
          </ListPage.Header>
          <ListPage.Body>
            <div className="flex flex-1 items-center justify-center">
              <LoadingIndicator size="lg" />
            </div>
          </ListPage.Body>
        </ListPage>
      </Container>
    </Box>
  );
}

function AllMembersFilterActions() {
  const { filters } = useMembersScreen();
  const segmentsEnabled = useFeatureFlag('memberSegments');
  const canChangeSegments = useCanChangeMemberViews();
  const navigate = useNavigate();
  const savedViews = useMemberViews();
  const activeView = useActiveMemberView(savedViews, filters.nql);

  if (segmentsEnabled) {
    return (
      <>
        <ClearFiltersButton />
        {filters.nql && canChangeSegments && (
          <SaveSegmentPopover
            filter={filters.nql}
            onCreated={(segment) => navigate(segmentPath(segment.slug))}
          />
        )}
      </>
    );
  }

  return (
    <>
      <ClearFiltersButton />
      {filters.nql && (
        <ManageViewPopover
          activeView={activeView}
          existingViews={savedViews}
          filter={filters.nql}
          onDeleted={() => filters.setFilters([])}
        />
      )}
    </>
  );
}

function AllMembers() {
  const mobileFilters = useMobileFilters();
  const { settings, filters, list } = useMembersScreen();
  const hasFilters = filters.filters.length > 0;
  const showControls = filters.hasFilterOrSearch || list.total > 0;
  const showHelpCards =
    !filters.hasFilterOrSearch &&
    !list.isLoading &&
    !list.isError &&
    list.total < MEMBERS_HELP_CARDS_LIMIT;
  const filterButton = showControls && (!hasFilters || mobileFilters) && (
    <MembersFilterButton>
      <AllMembersFilterActions />
    </MembersFilterButton>
  );

  return (
    <>
      <MembersScreen.Header>
        <PageHeader blurredBackground={false} sticky={false}>
          <PageHeader.Left>
            <PageHeader.Title>
              Members <MembersCount />
            </PageHeader.Title>
          </PageHeader.Left>
          <PageHeader.Actions>
            <PageHeader.ActionGroup className="ml-auto flex-wrap justify-end sm:ml-0 sm:flex-nowrap">
              {showControls && <MembersSearch />}
              {mobileFilters && filterButton}
              {showControls && (
                <MembersMenu>
                  <ImportMembersItem />
                  <ExportMembersItem />
                  <BulkMemberItems />
                </MembersMenu>
              )}
              {!mobileFilters && filterButton}
              {showControls && <NewMemberButton />}
              <ImportMembersDialog onImportComplete={list.refetch} />
            </PageHeader.ActionGroup>
          </PageHeader.Actions>
        </PageHeader>
        {showControls && <MembersMobileSearchRow />}
        {showControls && hasFilters && (
          <MembersFilterBar>
            <AllMembersFilterActions />
          </MembersFilterBar>
        )}
        <MembersSubscriptionsBanner />
      </MembersScreen.Header>
      <MembersScreen.Body>
        <MembersResults>
          {filters.hasFilterOrSearch ? (
            <NoMatchingMembers />
          ) : (
            <MembersEmptyState
              membershipsEnabled={settings.membershipsEnabled}
              onMemberCreated={async () => {
                await list.query.refetch();
              }}
            />
          )}
        </MembersResults>
        {showHelpCards && (
          <div className={cn(list.members?.length && 'mt-8')}>
            <MembersHelpCards />
          </div>
        )}
      </MembersScreen.Body>
    </>
  );
}

function AllMembersPage({ settings }: { settings: MembersPageSettings }) {
  const filterState = useMembersFilterState(
    settings.timezone,
    settings.newsletters,
    settings.customFields,
  );

  return (
    <MembersScreen filterState={filterState} settings={settings}>
      <AllMembers />
    </MembersScreen>
  );
}

const Members: React.FC = () => {
  const [searchParams] = useSearchParams();
  const settings = useMembersPageSettings(searchParams.get('filter') ?? undefined);

  if (!settings) {
    return (
      <MembersLoading>
        <PageHeader.Title>Members</PageHeader.Title>
      </MembersLoading>
    );
  }

  return <AllMembersPage settings={settings} />;
};

export default Members;
