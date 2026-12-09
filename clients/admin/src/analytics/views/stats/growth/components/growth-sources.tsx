import {
  AnalyticsSheetContent as SheetContent,
  AnalyticsSheetHeader as SheetHeader,
} from '@/shared/analytics/compact-data-list';
import { mobileAnalyticsViewAll } from '@/shared/analytics/compact-data-list';
import DisabledSourcesIndicator from '@/shared/analytics/disabled-sources-indicator';
import React, { useState } from 'react';
import SortButton from '@/analytics/views/stats/components/sort-button';
import SourceIcon from '@/shared/analytics/source-icon';
import { GrowthSortControl } from './growth-table';
import {
  GrowthMetricCell,
  compactGrowthRow,
  compactGrowthSource,
  compactGrowthTable,
} from '@/shared/analytics/growth-table';
import { Inline } from '@tryghost/shade/primitives';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import {
  Button,
  EmptyIndicator,
  Sheet,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@tryghost/shade/components';
import { LucideIcon, cn, formatNumber } from '@tryghost/shade/utils';
import { getFaviconDomain, getSymbol } from '@tryghost/admin-x-framework';
import {
  useMembersTrackSources,
  usePaidMembersEnabled,
} from '@tryghost/admin-x-framework/api/settings';
import { getPeriodText, centsToDollars } from '@/shared/analytics/chart-helpers';
import { useAnalyticsData } from '@/shared/analytics/use-analytics-data';
import { useMrrHistory } from '@tryghost/admin-x-framework/api/stats';
import { useTopSourcesGrowth } from '@/analytics/hooks/use-top-sources-growth';

interface ProcessedReferrerData {
  source: string;
  free_members: number;
  paid_members: number;
  mrr: number; // Real MRR from database
  iconSrc: string;
  displayName: string;
  linkUrl?: string;
}

type SourcesOrder = 'free_members desc' | 'paid_members desc' | 'mrr desc' | 'source desc';

interface GrowthSourcesTableProps {
  data: ProcessedReferrerData[];
  currencySymbol: string;
  limit?: number;
  defaultSourceIconUrl: string;
}

const GrowthSourcesTableBody: React.FC<GrowthSourcesTableProps> = ({
  data,
  currencySymbol,
  limit,
  defaultSourceIconUrl,
}) => {
  // Data is already sorted by the backend, so we just need to apply limit if specified
  const displayData = limit ? data.slice(0, limit) : data;
  const paidMembersEnabled = usePaidMembersEnabled();
  const mobile = useFeatureFlag('admin7Mobile');

  return (
    <TableBody>
      {displayData.map((row) => (
        <TableRow key={row.source} className={cn('last:border-none', mobile && compactGrowthRow)}>
          <TableCell
            className={cn(
              'font-medium',
              mobile &&
                'max-lg:@max-[800px]/growth:col-span-full max-lg:@max-[800px]/growth:min-w-0 max-lg:@max-[800px]/growth:p-0 max-lg:@max-[800px]/growth:font-semibold max-lg:@max-[800px]/growth:[overflow-wrap:anywhere] max-lg:@max-[800px]/growth:whitespace-normal',
            )}
          >
            <Inline align="center" className={mobile ? compactGrowthSource : undefined} gap="sm">
              <SourceIcon
                defaultSourceIconUrl={defaultSourceIconUrl}
                displayName={row.displayName}
                iconSrc={row.iconSrc}
              />
              {row.linkUrl ? (
                <a className="hover:underline" href={row.linkUrl} rel="noreferrer" target="_blank">
                  {row.displayName}
                </a>
              ) : (
                <span>{row.displayName}</span>
              )}
            </Inline>
          </TableCell>
          <GrowthMetricCell label="Free members">
            +{formatNumber(row.free_members)}
          </GrowthMetricCell>
          {paidMembersEnabled && (
            <>
              <GrowthMetricCell label="Paid members">
                +{formatNumber(row.paid_members)}
              </GrowthMetricCell>
              <GrowthMetricCell label="MRR impact">
                +{currencySymbol}
                {formatNumber(centsToDollars(row.mrr))}
              </GrowthMetricCell>
            </>
          )}
        </TableRow>
      ))}
    </TableBody>
  );
};

interface GrowthSourcesProps {
  range: number;
  limit?: number;
  showViewAll?: boolean;
  sortBy?: SourcesOrder;
  setSortBy?: (sortBy: SourcesOrder) => void;
}

const GrowthSources: React.FC<GrowthSourcesProps> = ({
  range,
  limit = 20,
  showViewAll = false,
  sortBy: externalSortBy,
  setSortBy: externalSetSortBy,
}) => {
  const { site } = useAnalyticsData();
  const { data: mrrHistoryResponse } = useMrrHistory();
  const paidMembersEnabled = usePaidMembersEnabled();
  const mobile = useFeatureFlag('admin7Mobile');
  const membersTrackSources = useMembersTrackSources();

  // Use external sort state if provided, otherwise use internal state
  const [internalSortBy, setInternalSortBy] = useState<SourcesOrder>('free_members desc');
  const sortBy = externalSortBy || internalSortBy;
  const setSortBy = externalSetSortBy || setInternalSortBy;

  // Convert our sort format to backend format
  const backendOrderBy = sortBy
    .replace('free_members', 'signups')
    .replace('paid_members', 'paid_conversions');

  // Use the new endpoint with server-side sorting and limiting
  const { data: referrersData, isLoading } = useTopSourcesGrowth(range, backendOrderBy, limit);

  // Get site URL for favicon processing
  const siteUrl = site.url;
  const defaultSourceIconUrl = 'https://www.google.com/s2/favicons?domain=ghost.org&sz=64';

  // Get currency symbol from MRR history (same logic as Posts app)
  const currencySymbol = React.useMemo(() => {
    if (mrrHistoryResponse?.stats && mrrHistoryResponse?.meta?.totals) {
      const mrrTotals = mrrHistoryResponse.meta.totals;
      let currentMax = mrrTotals[0];
      if (!currentMax) {
        return getSymbol('usd');
      }

      for (const total of mrrTotals) {
        if (total.mrr > currentMax.mrr) {
          currentMax = total;
        }
      }

      return getSymbol(currentMax.currency);
    }
    return getSymbol('usd');
  }, [mrrHistoryResponse]);

  // Process data for display (no client-side sorting needed since backend handles it)
  const processedData = React.useMemo((): ProcessedReferrerData[] => {
    if (!referrersData?.stats) {
      return [];
    }

    // Map the backend data to our display format
    // Backend already returns normalized source names, so no need for client-side normalization
    return referrersData.stats.map((item) => {
      const source = item.source || 'Direct'; // Backend should handle this, but fallback just in case
      const { domain: faviconDomain } = getFaviconDomain(source, siteUrl);
      const iconSrc = faviconDomain
        ? `https://www.faviconextractor.com/favicon/${faviconDomain}?larger=true`
        : defaultSourceIconUrl;
      // Don't link Direct sources since they represent direct traffic to the site
      const linkUrl = faviconDomain && source !== 'Direct' ? `https://${faviconDomain}` : undefined;

      return {
        source,
        free_members: item.signups, // Backend returns 'signups', we map to 'free_members' for display
        paid_members: item.paid_conversions, // Backend returns 'paid_conversions', we map to 'paid_members' for display
        mrr: item.mrr,
        iconSrc,
        displayName: source,
        linkUrl,
      };
    });
  }, [referrersData, siteUrl]);

  const title = 'Top sources';
  const description = `Where did your growth come from ${getPeriodText(range)}`;

  // Return disabled state immediately if member source tracking is disabled
  if (!membersTrackSources) {
    return (
      <TableBody>
        <TableRow className="last:border-none">
          <TableCell
            className="border-none py-12 group-hover:bg-transparent!"
            colSpan={paidMembersEnabled ? 4 : 2}
          >
            <DisabledSourcesIndicator />
          </TableCell>
        </TableRow>
      </TableBody>
    );
  }

  if (isLoading) {
    return (
      <TableBody>
        <TableRow className="last:border-none">
          <TableCell className="border-none py-2" colSpan={1}>
            <Skeleton containerClassName="space-y-2" count={5} maxWidth={75} randomize />
          </TableCell>
        </TableRow>
      </TableBody>
    );
  }

  return (
    <>
      {processedData.length > 0 ? (
        <GrowthSourcesTableBody
          currencySymbol={currencySymbol}
          data={processedData}
          defaultSourceIconUrl={defaultSourceIconUrl}
          limit={limit}
        />
      ) : (
        <TableBody>
          <TableRow className="last:border-none">
            <TableCell
              className="border-none py-12 group-hover:bg-transparent!"
              colSpan={paidMembersEnabled ? 4 : 2}
            >
              <EmptyIndicator
                description="Try adjusting your date range to see more data."
                title={`No conversions ${getPeriodText(range)}`}
              >
                <LucideIcon.FileText strokeWidth={1.5} />
              </EmptyIndicator>
            </TableCell>
          </TableRow>
        </TableBody>
      )}
      {showViewAll && processedData.length > limit && (
        <TableFooter className="border-none bg-transparent hover:bg-transparent!">
          <TableRow>
            <TableCell
              className="border-none bg-transparent px-0 pb-0 hover:bg-transparent!"
              colSpan={4}
            >
              <Sheet>
                <SheetTrigger asChild>
                  <Button className={mobile ? mobileAnalyticsViewAll : undefined} variant="outline">
                    View all <LucideIcon.TableOfContents />
                  </Button>
                </SheetTrigger>
                <SheetContent className="overflow-y-auto pt-0 sm:max-w-[420px]">
                  <SheetHeader className="sticky top-0 z-40 -mx-6 bg-surface-elevated/60 p-6 backdrop-blur">
                    <SheetTitle>{title}</SheetTitle>
                    <SheetDescription>{description}</SheetDescription>
                  </SheetHeader>
                  <div className={cn('group/datalist', mobile && '@container/growth')}>
                    {mobile && (
                      <Inline className="mb-4 lg:hidden" justify="end">
                        <GrowthSortControl
                          paidMembersEnabled={paidMembersEnabled}
                          setSortBy={setSortBy}
                          sortBy={sortBy}
                        />
                      </Inline>
                    )}
                    <Table className={mobile ? compactGrowthTable : undefined}>
                      <TableHeader
                        className={mobile ? 'max-lg:@max-[800px]/growth:hidden' : undefined}
                      >
                        <TableRow>
                          <TableHead>Source</TableHead>
                          <TableHead className="w-[110px] text-right">
                            <SortButton
                              activeSortBy={sortBy}
                              setSortBy={setSortBy}
                              sortBy="free_members desc"
                            >
                              Free members
                            </SortButton>
                          </TableHead>
                          {paidMembersEnabled && (
                            <>
                              <TableHead className="w-[110px] text-right">
                                <SortButton
                                  activeSortBy={sortBy}
                                  setSortBy={setSortBy}
                                  sortBy="paid_members desc"
                                >
                                  Paid members
                                </SortButton>
                              </TableHead>
                              <TableHead className="w-[110px] text-right">
                                <SortButton
                                  activeSortBy={sortBy}
                                  setSortBy={setSortBy}
                                  sortBy="mrr desc"
                                >
                                  MRR impact
                                </SortButton>
                              </TableHead>
                            </>
                          )}
                        </TableRow>
                      </TableHeader>
                      <GrowthSourcesTableBody
                        currencySymbol={currencySymbol}
                        data={processedData}
                        defaultSourceIconUrl={defaultSourceIconUrl}
                      />
                    </Table>
                  </div>
                </SheetContent>
              </Sheet>
            </TableCell>
          </TableRow>
        </TableFooter>
      )}
    </>
  );
};

export default GrowthSources;
