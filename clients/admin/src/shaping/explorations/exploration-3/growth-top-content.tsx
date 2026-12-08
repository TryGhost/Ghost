import DisabledSourcesIndicator from '@/shared/analytics/disabled-sources-indicator';
import React, { useMemo, useState } from 'react';
import SortButton from '@/analytics/views/stats/components/sort-button';
import SourceIcon from '@/shared/analytics/source-icon';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  DataList,
  DataListBody,
  DataListItemContent,
  DataListRow,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  EmptyIndicator,
  SkeletonTable,
} from '@tryghost/shade/components';
import { CONTENT_TYPES, type ContentType } from '@/analytics/utils/content-helpers';
import { LucideIcon, cn, formatNumber } from '@tryghost/shade/utils';
import { centsToDollars, getPeriodText } from '@/shared/analytics/chart-helpers';
import { getClickHandler } from '@/analytics/utils/url-helpers';
import { getFaviconDomain, useNavigate } from '@tryghost/admin-x-framework';
import {
  useMembersTrackSources,
  usePaidMembersEnabled,
} from '@tryghost/admin-x-framework/api/settings';
import { useAnalyticsData } from '@/shared/analytics/use-analytics-data';
import { useTopPostsStatsWithRange } from '@/analytics/hooks/use-top-posts-stats-with-range';
import { useTopSourcesGrowth } from '@/analytics/hooks/use-top-sources-growth';
import type { TopPostStatItem } from '@tryghost/admin-x-framework/api/stats';

// EXPLORATION ONLY — never merge (see src/shaping/README.md).
//
// Exploration 3's Growth list, in place of today's top content table
// (analytics/views/stats/growth/growth.tsx): a list as the other tabs' (the
// same Card and DataList pieces as Newsletters' Emails, emails-list.tsx, so
// web-traffic.css styles it the same way). Its title names what's shown,
// "Top posts & pages" to start, and the chevron after it switches between
// posts & pages, posts, pages and sources, as Exploration 1's Top content
// (exploration-1/top-content.tsx). The title row carries the column labels,
// Analytics' SortButton, which sort the list. Each row is one line: its
// type's icon (a source's favicon) and its title, then its numbers.

type GrowthOrder = 'free_members desc' | 'paid_members desc' | 'mrr desc';

// Every column's width, so the labels sit over their values
const COLUMN = 'w-[112px] shrink-0 text-right';

const TITLES: Record<string, string> = {
  [CONTENT_TYPES.POSTS_AND_PAGES]: 'Top posts & pages',
  [CONTENT_TYPES.POSTS]: 'Top posts',
  [CONTENT_TYPES.PAGES]: 'Top pages',
  [CONTENT_TYPES.SOURCES]: 'Top sources',
};

const DEFAULT_SOURCE_ICON_URL = 'https://www.google.com/s2/favicons?domain=ghost.org&sz=64';

interface GrowthRow {
  key: string;
  title: string;
  icon: React.ReactNode;
  free_members: number;
  paid_members: number;
  mrr: number;
  onClick?: () => void;
}

const rowIcon = (attributionUrl: string, attributionType: string | null) => {
  if (attributionUrl === '/') {
    return (
      <LucideIcon.House aria-label="Homepage" className="size-4 shrink-0 text-muted-foreground" />
    );
  }
  if (attributionType === 'post') {
    return (
      <LucideIcon.PenLine aria-label="Post" className="size-4 shrink-0 text-muted-foreground" />
    );
  }
  if (attributionType === 'page') {
    return <LucideIcon.File aria-label="Page" className="size-4 shrink-0 text-muted-foreground" />;
  }
  return <span className="size-4 shrink-0" />;
};

// A number with a + when it grew, as today's table
const Gain: React.FC<{ value: number }> = ({ value }) => (
  <span className={COLUMN}>
    {value > 0 && '+'}
    {formatNumber(value)}
  </span>
);

interface GrowthTopContentProps {
  range: number;
  currencySymbol: string;
  isLoading: boolean;
}

const ROW_LIMIT = 10;

const GrowthTopContent: React.FC<GrowthTopContentProps> = ({
  range,
  currencySymbol,
  isLoading,
}) => {
  const navigate = useNavigate();
  const { site } = useAnalyticsData();
  const paidMembersEnabled = usePaidMembersEnabled();
  const membersTrackSources = useMembersTrackSources();
  const [sortBy, setSortBy] = useState<GrowthOrder>('free_members desc');
  const [contentType, setContentType] = useState<ContentType>(CONTENT_TYPES.POSTS_AND_PAGES);
  const isSources = contentType === CONTENT_TYPES.SOURCES;

  // Posts and pages: today's query and its de-duplication (growth.tsx)
  const { data: topPostsData, isLoading: isPostsLoading } = useTopPostsStatsWithRange(
    range,
    sortBy,
    isSources ? CONTENT_TYPES.POSTS_AND_PAGES : contentType,
  );

  // Sources: GrowthSources' query (growth/components/growth-sources.tsx)
  const { data: sourcesData, isLoading: isSourcesLoading } = useTopSourcesGrowth(
    range,
    sortBy.replace('free_members', 'signups').replace('paid_members', 'paid_conversions'),
    20,
  );

  const rows = useMemo<GrowthRow[]>(() => {
    if (isSources) {
      return (sourcesData?.stats ?? []).map((item) => {
        const source = item.source || 'Direct';
        const { domain } = getFaviconDomain(source, site.url);
        const iconSrc = domain
          ? `https://www.faviconextractor.com/favicon/${domain}?larger=true`
          : DEFAULT_SOURCE_ICON_URL;
        return {
          key: source,
          title: source,
          icon: (
            <SourceIcon
              defaultSourceIconUrl={DEFAULT_SOURCE_ICON_URL}
              displayName={source}
              iconSrc={iconSrc}
            />
          ),
          free_members: item.signups,
          paid_members: item.paid_conversions,
          mrr: item.mrr,
        };
      });
    }

    const unique = new Map<string, TopPostStatItem>();
    (topPostsData?.stats ?? []).forEach((item) => {
      const key =
        item.post_id ||
        (item.title && item.title.trim() !== '' ? item.title : item.attribution_url);
      if (!key) {
        return;
      }
      const existing = unique.get(key);
      if (existing) {
        existing.free_members += item.free_members;
        existing.paid_members += item.paid_members;
        existing.mrr += item.mrr;
      } else {
        unique.set(key, { ...item });
      }
    });

    return Array.from(unique.entries()).map(([key, item]) => {
      const isPost = Boolean(item.post_id) && item.attribution_type === 'post';
      return {
        key,
        title: item.title || item.attribution_url,
        icon: rowIcon(item.attribution_url, item.attribution_type),
        free_members: item.free_members,
        paid_members: item.paid_members,
        mrr: item.mrr,
        onClick: isPost
          ? getClickHandler(
              item.attribution_url,
              item.post_id ?? undefined,
              site.url || '',
              navigate,
              item.attribution_type ?? undefined,
            )
          : undefined,
      };
    });
  }, [isSources, sourcesData, topPostsData, site.url, navigate]);

  // While a switch (or a sort) loads, the last rows stay up, so the page
  // doesn't shrink to a skeleton and pull the scroll position up with it
  const isQueryLoading = isLoading || (isSources ? isSourcesLoading : isPostsLoading);
  const [lastRows, setLastRows] = useState<GrowthRow[] | null>(null);
  if (!isQueryLoading && rows !== lastRows) {
    setLastRows(rows);
  }
  // Every view the same length (Sources has 10), so switching between them
  // doesn't change the page's height either
  const shownRows = (isQueryLoading ? (lastRows ?? []) : rows).slice(0, ROW_LIMIT);
  const isListLoading = isQueryLoading && !lastRows;

  const columns: { key: GrowthOrder; label: string }[] = [
    { key: 'free_members desc', label: 'Free members' },
    ...(paidMembersEnabled
      ? [
          { key: 'paid_members desc' as const, label: 'Paid members' },
          { key: 'mrr desc' as const, label: 'MRR impact' },
        ]
      : []),
  ];

  return (
    <Card className="group/datalist" data-testid="top-content-card">
      {/* The title row: the title and its chevron menu, then the column
          labels over their numbers */}
      <div className="flex items-center justify-between gap-6 px-6 pt-6 pb-5">
        <CardHeader className="p-0">
          <div className="flex items-center gap-1">
            <CardTitle>{TITLES[contentType]}</CardTitle>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  aria-label="Choose what to show"
                  className="text-muted-foreground [&_svg]:size-4"
                  size="icon-sm"
                  type="button"
                  variant="ghost"
                >
                  <LucideIcon.ChevronDown />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuRadioGroup
                  value={contentType}
                  onValueChange={(value) => setContentType(value as ContentType)}
                >
                  <DropdownMenuRadioItem value={CONTENT_TYPES.POSTS_AND_PAGES}>
                    Posts & pages
                  </DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value={CONTENT_TYPES.POSTS}>Posts</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value={CONTENT_TYPES.PAGES}>Pages</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value={CONTENT_TYPES.SOURCES}>
                    Sources
                  </DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </CardHeader>
        <div className="flex shrink-0 items-center gap-2">
          {columns.map((column) => (
            <div key={column.key} className={cn(COLUMN, 'flex justify-end')}>
              <SortButton activeSortBy={sortBy} setSortBy={setSortBy} sortBy={column.key}>
                {column.label}
              </SortButton>
            </div>
          ))}
        </div>
      </div>
      <CardContent className="overflow-hidden">
        {!membersTrackSources ? (
          <div className="py-12">
            <DisabledSourcesIndicator />
          </div>
        ) : isListLoading ? (
          <SkeletonTable className="mt-3" />
        ) : shownRows.length > 0 ? (
          <DataList>
            <DataListBody>
              {shownRows.map((row) => (
                <DataListRow
                  key={row.key}
                  className={cn('group/row', row.onClick && 'hover:cursor-pointer')}
                  onClick={row.onClick}
                >
                  <DataListItemContent className="max-w-none min-w-0 flex-1">
                    <div className="flex items-center space-x-2 overflow-hidden">
                      {row.icon}
                      <div className={cn('truncate', row.onClick && 'group-hover/row:underline')}>
                        {row.title}
                      </div>
                    </div>
                  </DataListItemContent>
                  <div className="z-10 flex shrink-0 items-center gap-2 font-mono text-md">
                    <Gain value={row.free_members} />
                    {paidMembersEnabled && (
                      <>
                        <Gain value={row.paid_members} />
                        <span className={COLUMN}>
                          {row.mrr > 0 && '+'}
                          {currencySymbol}
                          {formatNumber(centsToDollars(row.mrr))}
                        </span>
                      </>
                    )}
                  </div>
                </DataListRow>
              ))}
            </DataListBody>
          </DataList>
        ) : (
          <EmptyIndicator
            className="w-full py-20"
            description="Try adjusting your date range to see more data."
            title={`No conversions ${getPeriodText(range)}`}
          >
            <LucideIcon.ChartColumnIncreasing strokeWidth={1.5} />
          </EmptyIndicator>
        )}
      </CardContent>
    </Card>
  );
};

export default GrowthTopContent;
