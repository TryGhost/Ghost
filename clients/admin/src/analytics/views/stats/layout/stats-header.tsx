import React from 'react';
import DateRangeSelect from '@/analytics/views/stats/components/date-range-select';
import NewsletterSelect from '@/analytics/views/stats/components/newsletter-select';
import { type Newsletter } from '@tryghost/admin-x-framework/api/newsletters';
import { type STATS_RANGES } from '@/shared/analytics/constants';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import { H1 } from '@tryghost/shade/primitives';
import { LucideIcon, cn, formatNumber, useIsMobile } from '@tryghost/shade/utils';
import {
  Navbar,
  NavbarActions,
  NavbarNavigation,
  PageMenu,
  PageMenuItem,
} from '@tryghost/shade/components';
import { ListPage, usePageChrome } from '@tryghost/shade/page-templates';
import { PageHeader } from '@tryghost/shade/patterns';
import { useActiveVisitors, useLocation, useNavigate } from '@tryghost/admin-x-framework';
import {
  useNewslettersEnabled,
  useWebAnalyticsEnabled,
} from '@tryghost/admin-x-framework/api/settings';
import { useAnalyticsData } from '@/shared/analytics/use-analytics-data';

interface StatsHeaderProps {
  children?: React.ReactNode;
  newsletters?: Newsletter[];
  excludeRanges?: (keyof typeof STATS_RANGES)[];
  hasFilters?: boolean;
}

const StatsHeader: React.FC<StatsHeaderProps> = ({
  children,
  newsletters,
  excludeRanges,
  hasFilters,
}) => {
  const mobile = useFeatureFlag('admin7Mobile');
  const compact = useIsMobile() && mobile;
  const navigate = useNavigate();
  const location = useLocation();
  const webAnalyticsEnabled = useWebAnalyticsEnabled();
  const newslettersEnabled = useNewslettersEnabled();
  const { site, statsConfig } = useAnalyticsData();
  const { largeTitles } = usePageChrome();
  const { activeVisitors, isLoading: isActiveVisitorsLoading } = useActiveVisitors({
    statsConfig,
    // Under large titles the frame's top bar shows them instead
    enabled: webAnalyticsEnabled && !largeTitles,
  });
  const normalizedPath = location.pathname.endsWith('/')
    ? location.pathname
    : `${location.pathname}/`;

  const siteMeta = webAnalyticsEnabled && (
    <div className="flex items-center gap-2">
      {site?.url && (
        <div className="hidden items-center gap-1.5 sm:visible! sm:flex!">
          {/* No need for favicon as it's already shown in the left sidebar + globe icon represents "web" better */}
          <LucideIcon.Globe className="text-muted-foreground" size={16} strokeWidth={1.5} />
          <a
            className="font-medium transition-all hover:opacity-75 dark:text-gray-100"
            href={site.url}
            rel="noopener noreferrer"
            target="_blank"
            title={`Visit ${new URL(site.url).hostname}`}
          >
            {new URL(site.url).hostname}
          </a>
          <span className="text-border">|</span>
        </div>
      )}
      <div
        className="flex items-center gap-2 text-muted-foreground"
        title="Active visitors in the last 5 minutes · Updates every 60 seconds"
      >
        <span>{isActiveVisitorsLoading ? '' : formatNumber(activeVisitors)} online</span>
        <div
          className={`size-2 rounded-full ${isActiveVisitorsLoading ? 'animate-pulse bg-muted' : activeVisitors ? 'bg-green-500' : 'border border-muted-foreground'}`}
        ></div>
      </div>
    </div>
  );
  const date = <DateRangeSelect compact={compact} excludeRanges={excludeRanges} />;
  const newsletter = newsletters && (
    <NewsletterSelect compact={compact} newsletters={newsletters} />
  );
  const headerActions = compact && (
    <PageHeader.ActionGroup>
      {newsletter}
      {date}
    </PageHeader.ActionGroup>
  );
  const navbarActions = (
    <>
      {!compact && hasFilters && <NavbarActions>{date}</NavbarActions>}
      {(children || !compact) && (
        <NavbarActions
          className={
            hasFilters && !compact ? 'mt-0! [grid-area:subactions] lg:mt-[25px]!' : undefined
          }
        >
          {children}
          {!compact && newsletter}
          {!compact && !hasFilters && date}
        </NavbarActions>
      )}
    </>
  );
  const tabs = (
    <NavbarNavigation>
      <PageMenu value={normalizedPath} responsive>
        <PageMenuItem
          value="/analytics/"
          onClick={() => {
            navigate('/analytics/');
          }}
        >
          Overview
        </PageMenuItem>

        {webAnalyticsEnabled && (
          <PageMenuItem
            value="/analytics/web/"
            onClick={() => {
              navigate('/analytics/web/');
            }}
          >
            Web traffic
          </PageMenuItem>
        )}

        {newslettersEnabled && (
          <PageMenuItem
            value="/analytics/newsletters/"
            onClick={() => {
              navigate('/analytics/newsletters/');
            }}
          >
            Newsletters
          </PageMenuItem>
        )}

        <PageMenuItem
          value="/analytics/growth/"
          onClick={() => {
            navigate('/analytics/growth/');
          }}
        >
          Growth
        </PageMenuItem>
      </PageMenu>
    </NavbarNavigation>
  );

  // With large titles on (admin7Design), the screen is a list page: the title
  // large above a sticky header holding the tabs. No site meta: large titles
  // only show inside the admin frame, whose top bar already has the visitors
  // online
  if (largeTitles) {
    return (
      <ListPage.Header>
        <PageHeader blurredBackground={false} sticky={false}>
          <PageHeader.Left>
            <PageHeader.Title>Analytics</PageHeader.Title>
          </PageHeader.Left>
          {compact && <PageHeader.Actions>{headerActions}</PageHeader.Actions>}
        </PageHeader>
        <Navbar className="mt-4! flex-col items-start gap-y-0 border-none pt-0! pb-4! lg:flex-row lg:items-center">
          {tabs}
          {navbarActions}
        </Navbar>
      </ListPage.Header>
    );
  }

  return (
    <>
      <header className="z-40 -mx-(--page-gutter) bg-white/70 backdrop-blur-md dark:bg-background">
        <div
          className="relative flex w-full flex-wrap items-center justify-between gap-5 px-(--page-gutter) pt-[28px]! pb-0 max-sm:pt-5!"
          data-header="header"
        >
          <H1
            className="flex min-h-[var(--control-height)] items-center text-lg font-semibold tracking-normal whitespace-nowrap"
            data-header="header-title"
          >
            Analytics
          </H1>
          {compact ? (
            <div className="flex items-center gap-2">
              {siteMeta}
              {headerActions}
            </div>
          ) : (
            siteMeta
          )}
        </div>
      </header>
      <Navbar
        className={cn(
          'sticky top-0 z-40 transform-gpu flex-col items-start gap-y-0 border-none bg-white/70 pb-6 backdrop-blur-md lg:flex-row lg:items-center dark:bg-background',
          compact ? 'pt-2' : 'pt-9',
        )}
      >
        {tabs}
        {navbarActions}
      </Navbar>
    </>
  );
};

export default StatsHeader;
