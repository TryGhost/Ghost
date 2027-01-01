import React, { useEffect, useState } from 'react';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  Button,
} from '@tryghost/shade/components';
import { PageHeader, useMobileFilters } from '@tryghost/shade/patterns';
import { Box, Container, H1 } from '@tryghost/shade/primitives';
import { cn } from '@tryghost/shade/utils';
import { ListPage, usePageChrome } from '@tryghost/shade/page-templates';
import { toast } from 'sonner';
import {
  Link,
  Navigate,
  useNavigate,
  useParams,
  useSearchParams,
} from '@tryghost/admin-x-framework';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import type { Segment } from '@tryghost/admin-x-framework/api/segments';
import { BulkMemberItems, ExportMembersItem, MembersMenu } from '@/members/components/members-menu';
import { useMembersFilterState } from '@/members/hooks/use-members-filter-state';
import {
  type MembersPageSettings,
  useMembersPageSettings,
} from '@/members/hooks/use-members-page-settings';
import { useCanChangeMemberViews, useMemberViewsQuery } from '@/members/hooks/use-member-views';
import { ResetSegmentButton, SaveSegmentChanges } from './member-segment-actions';
import { EditSegmentButton } from './edit-segment-button';
import { segmentPath } from './segment-path';
import { MembersLoading } from '@/members/members';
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
} from '@/members/members-screen';
import { useMembersScreen } from '@/members/members-screen-context';

// With large titles on, the header sticks as a whole once its breadcrumb is 24px from the top, and
// its buttons are level with the name's first line, under the breadcrumb.
const LARGE_TITLE_CLASS_NAME = [
  '[&_[data-list-page=list-page]]:[--list-page-header-top:min(0px,calc(24px-var(--large-title-space)))]',
  '[&_[data-list-page=header]]:top-(--list-page-header-top)',
  '[&_[data-list-page=header]]:bg-background',
  '[&_[data-list-page=header]]:pt-(--large-title-space)!',
  '[&_[data-list-page=header]:has([data-slot=filter-bar])]:pb-0!',
  '[&_[data-page-header=left]]:flex-1',
  '[&_[data-page-header=actions]]:mt-12',
  '[&_[data-page-header=actions]]:min-h-[calc(var(--large-title-size)*1.15)]',
].join(' ');

function SegmentTrail({
  name,
  children,
}: {
  name: string | undefined;
  children?: React.ReactNode;
}) {
  return (
    <PageHeader.Breadcrumb>
      <Breadcrumb>
        <BreadcrumbList>
          <BreadcrumbItem>
            <BreadcrumbLink asChild>
              <Link data-test-link="members-back" to="/members">
                Members
              </Link>
            </BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbPage data-testid="segment-title">{name}</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
      {children}
    </PageHeader.Breadcrumb>
  );
}

function SegmentTitle({ name, count }: { name: string | undefined; count?: React.ReactNode }) {
  const { largeTitles } = usePageChrome();

  if (largeTitles) {
    return (
      <>
        <SegmentTrail name={name} />
        <H1 className="mt-3 line-clamp-3 text-[length:var(--large-title-size)]! leading-[1.15]! font-title! tracking-[-0.03em]! break-words [&_[data-page-header=count]]:ml-2 [&_[data-page-header=count]]:tracking-normal">
          {name} {count}
        </H1>
      </>
    );
  }

  return <SegmentTrail name={name}>{count}</SegmentTrail>;
}

function SegmentFilterActions({ segment }: { segment: Segment }) {
  const { filters } = useMembersScreen();
  const canChangeSegments = useCanChangeMemberViews();

  return (
    <>
      <ResetSegmentButton segment={segment} />
      {filters.nql && canChangeSegments && (
        <SaveSegmentChanges filter={filters.nql} segment={segment} />
      )}
    </>
  );
}

interface SegmentLeaving {
  onDeleting: (deleting: boolean) => void;
  onGone: () => void;
}

function SegmentMembers({
  segment,
  isDraft,
  onDeleting,
  onGone,
}: { segment: Segment; isDraft: boolean } & SegmentLeaving) {
  const mobileFilters = useMobileFilters();
  const navigate = useNavigate();
  const { filters, list } = useMembersScreen();
  const canChangeSegments = useCanChangeMemberViews();
  const filterActions = isDraft && <SegmentFilterActions segment={segment} />;
  const sheetClear = isDraft
    ? { label: 'Reset', onSelect: () => navigate(segmentPath(segment.slug)) }
    : undefined;

  return (
    <>
      <MembersScreen.Header>
        <PageHeader blurredBackground={false} sticky={false}>
          <PageHeader.Left>
            <SegmentTitle count={<MembersCount />} name={segment.name} />
          </PageHeader.Left>
          <PageHeader.Actions>
            <PageHeader.ActionGroup className="ml-auto flex-wrap justify-end sm:ml-0 sm:flex-nowrap">
              <MembersSearch />
              {mobileFilters && (
                <MembersFilterButton sheetClear={sheetClear}>{filterActions}</MembersFilterButton>
              )}
              {mobileFilters && isDraft && filters.filters.length === 0 && (
                <ResetSegmentButton segment={segment} />
              )}
              {list.total > 0 && (
                <MembersMenu>
                  <ExportMembersItem />
                  <BulkMemberItems />
                </MembersMenu>
              )}
              {canChangeSegments && (
                <EditSegmentButton
                  segment={segment}
                  onDeleted={() => navigate('/members')}
                  onDeleting={onDeleting}
                  onGone={onGone}
                />
              )}
            </PageHeader.ActionGroup>
          </PageHeader.Actions>
        </PageHeader>
        <MembersMobileSearchRow />
        <MembersFilterBar sheetClear={sheetClear}>{filterActions}</MembersFilterBar>
        <MembersSubscriptionsBanner />
      </MembersScreen.Header>
      <MembersScreen.Body>
        <MembersResults>
          <NoMatchingMembers />
        </MembersResults>
      </MembersScreen.Body>
    </>
  );
}

function SegmentMembersPage({
  segment,
  settings,
  onDeleting,
  onGone,
}: {
  segment: Segment;
  settings: MembersPageSettings;
} & SegmentLeaving) {
  const filterState = useMembersFilterState(
    settings.timezone,
    settings.newsletters,
    settings.customFields,
    segment.filter,
  );

  return (
    <MembersScreen filterState={filterState} settings={settings}>
      <SegmentMembers
        isDraft={filterState.isDraft}
        segment={segment}
        onDeleting={onDeleting}
        onGone={onGone}
      />
    </MembersScreen>
  );
}

function SegmentLoadFailed({ name, onRetry }: { name: string | undefined; onRetry: () => void }) {
  return (
    <Box className="size-full">
      <Container className="relative flex h-full flex-col" size="page">
        <ListPage>
          <ListPage.Header className="py-4 max-sm:pt-5! sidebar:py-6">
            <PageHeader blurredBackground={false} sticky={false}>
              <PageHeader.Left>
                <SegmentTitle name={name} />
              </PageHeader.Left>
            </PageHeader>
          </ListPage.Header>
          <ListPage.Body>
            <div className="mb-16 flex flex-1 flex-col items-center justify-center">
              <h2 className="mb-2 text-xl font-medium">Error loading segment</h2>
              <p className="mb-4 text-muted-foreground">Please try again</p>
              <Button onClick={onRetry}>Retry</Button>
            </div>
          </ListPage.Body>
        </ListPage>
      </Container>
    </Box>
  );
}

function MissingSegment() {
  useEffect(() => {
    toast.info('That segment no longer exists', { id: 'segment-missing' });
  }, []);

  return <Navigate to="/members" replace />;
}

const SegmentMembersRoute: React.FC = () => {
  const { slug } = useParams();
  const segments = useMemberViewsQuery();
  const [searchParams] = useSearchParams();
  const segment = segments.data?.segments.find((candidate) => candidate.slug === slug);
  const settings = useMembersPageSettings(searchParams.get('filter') ?? segment?.filter);
  const segmentsEnabled = useFeatureFlag('memberSegments');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [goneId, setGoneId] = useState<string | null>(null);

  if (!settings || (!segments.data && !segments.isError)) {
    return (
      <MembersLoading>
        <SegmentTitle name={segment?.name} />
      </MembersLoading>
    );
  }

  if (!segmentsEnabled) {
    return <Navigate to="/members" replace />;
  }

  if (!segments.data) {
    return <SegmentLoadFailed name={undefined} onRetry={() => void segments.refetch()} />;
  }

  if (segment && segment.id === goneId) {
    return <MissingSegment />;
  }

  if (!segment) {
    return deletingId ? <Navigate to="/members" replace /> : <MissingSegment />;
  }

  return (
    <SegmentMembersPage
      key={segment.id}
      segment={segment}
      settings={settings}
      onDeleting={(deleting) => setDeletingId(deleting ? segment.id : null)}
      onGone={() => setGoneId(segment.id)}
    />
  );
};

export default function SegmentPage() {
  const { largeTitles } = usePageChrome();

  return (
    <div className={cn('contents', largeTitles && LARGE_TITLE_CLASS_NAME)}>
      <SegmentMembersRoute />
    </div>
  );
}
