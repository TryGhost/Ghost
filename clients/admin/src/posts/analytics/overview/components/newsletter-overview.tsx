import {
  AnalyticsDataList as DataList,
  AnalyticsDataListBar as DataListBar,
  AnalyticsDataListRow as DataListRow,
  AnalyticsDataListItemContent as DataListItemContent,
  AnalyticsDataListItemValue as DataListItemValue,
} from '@/shared/analytics/compact-data-list';
import React, { useMemo } from 'react';
import PendingSendEmpty from '@/posts/analytics/email-sending-status/pending-send-empty';
import { OverviewSection } from './overview-section';
import { PostKpi } from '@/posts/analytics/components/kpi-card';
import { VisitorRow, VisitorTable } from '@/shared/analytics/visitor-table';
import {
  BarChartLoadingIndicator,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  type ChartConfig,
  DataListItemValueAbs,
  DataListItemValuePerc,
  Separator,
  SkeletonTable,
  DataListBody,
} from '@tryghost/shade/components';
import { HTable } from '@tryghost/shade/primitives';
import { KpiCardHeader, KpiCardHeaderLabel, KpiCardHeaderValue } from '@tryghost/shade/patterns';
import { LucideIcon, cn, formatNumber, formatPercentage } from '@tryghost/shade/utils';
import {
  NewsletterRadialChart,
  type NewsletterRadialChartData,
} from '@/posts/analytics/newsletter/components/newsletter-radial-chart';
import { type Post } from '@tryghost/admin-x-framework/api/posts';
import { cleanTrackedUrl } from '@/posts/analytics/utils/link-helpers';
import { useNavigate, useParams } from '@tryghost/admin-x-framework';
import { useEmailSendingStatusContext } from '@/posts/analytics/email-sending-status/email-sending-status-context';
import { usePostTopLinks } from '@/posts/analytics/hooks/use-post-top-links';

interface NewsletterOverviewProps {
  admin7Design: boolean;
  post: Post;
  isNewsletterStatsLoading: boolean;
  isWebShown?: boolean;
}

const NewsletterOverview: React.FC<NewsletterOverviewProps> = ({
  admin7Design,
  post,
  isNewsletterStatsLoading,
  isWebShown,
}) => {
  const { postId } = useParams();
  const navigate = useNavigate();
  const { isNewsletterDataHidden } = useEmailSendingStatusContext();

  // Calculate stats from post data
  const stats = useMemo(() => {
    const opened = post.email?.opened_count || 0;
    const sent = post.email?.email_count || 0;
    const clicked = post.count?.clicks || 0;

    return {
      opened,
      clicked,
      openedRate: sent > 0 ? opened / sent : 0,
      clickedRate: sent > 0 ? clicked / sent : 0,
      sent,
    };
  }, [post]);

  // Get top links for this post
  const { topLinks, isLoading: linksLoading } = usePostTopLinks();

  // "Clicked" Chart
  const commonChartData: NewsletterRadialChartData[] = [
    {
      datatype: 'Clicked',
      value: stats.clickedRate,
      fill: 'url(#gradientTeal)',
      color: 'var(--chart-teal)',
    },
    {
      datatype: 'Opened',
      value: stats.openedRate,
      fill: 'url(#gradientBlue)',
      color: 'var(--chart-blue)',
    },
  ];

  const commonChartConfig = {
    percentage: {
      label: 'Opened',
    },
    Average: {
      label: 'Clicked',
    },
    'This newsletter': {
      label: 'Opened',
    },
  } satisfies ChartConfig;

  const fullWidth = post.email_only || !isWebShown;

  if (admin7Design) {
    const breakdown = !isNewsletterDataHidden && (
      <section className={cn('order-1 min-w-0 pt-8', fullWidth && '@[800px]/stats:pt-0')}>
        <h3 className="section-heading border-b pb-3">Top clicked links</h3>
        {linksLoading || isNewsletterStatsLoading ? (
          <SkeletonTable className="pt-6" />
        ) : topLinks.length ? (
          <VisitorTable label="Link" valueLabel="Members">
            {topLinks.slice(0, fullWidth ? 10 : 5).map((link) => (
              <VisitorRow
                key={link.link.link_id}
                href={link.link.to}
                icon={<LucideIcon.Link className="text-muted-foreground" size={16} />}
                name={cleanTrackedUrl(link.link.to, true)}
                percentage={stats.clicked > 0 ? Math.min(link.count / stats.clicked, 1) : 0}
                visits={link.count}
              />
            ))}
          </VisitorTable>
        ) : (
          <div className="py-12 text-center text-sm text-muted-foreground">
            You have no links in your post.
          </div>
        )}
      </section>
    );
    return (
      <OverviewSection
        breakdown={breakdown}
        className={cn(
          fullWidth && isNewsletterDataHidden && 'col-span-full',
          !fullWidth && '@max-[800px]/stats:pt-8',
        )}
        title="Newsletter performance"
        to={isNewsletterDataHidden ? undefined : `/posts/analytics/${postId}/newsletter`}
      >
        {isNewsletterStatsLoading ? (
          <div className="grid h-(--overview-chart-height) place-items-center">
            <BarChartLoadingIndicator />
          </div>
        ) : (
          <PendingSendEmpty
            description="You'll see opens and clicks here once it finishes"
            title="Your newsletter is being sent"
          >
            <div className="grid grid-cols-2 gap-4">
              {[
                {
                  label: 'Open rate',
                  name: 'Opened',
                  count: stats.opened,
                  rate: stats.openedRate,
                  color: 'var(--chart-blue)',
                },
                {
                  label: 'Click rate',
                  name: 'Clicked',
                  count: stats.clicked,
                  rate: stats.clickedRate,
                  color: 'var(--chart-teal)',
                },
              ].map(({ label, name, count, rate, color }) => (
                <div key={label} className="min-w-0">
                  <PostKpi label={label} value={formatPercentage(rate)} borderless />
                  <div className="mt-5 flex h-(--overview-chart-height) items-center pb-4">
                    <NewsletterRadialChart
                      className="pointer-events-none aspect-square w-full max-w-[calc(var(--overview-chart-height)-16px)]"
                      config={commonChartConfig}
                      data={[{ datatype: name, value: rate, color, fill: color }]}
                      percentageLabel={name}
                      percentageValue={formatNumber(count)}
                      tooltip={false}
                      fitToContainer
                      thin
                    />
                  </div>
                </div>
              ))}
            </div>
          </PendingSendEmpty>
        )}
      </OverviewSection>
    );
  }

  return (
    <Card className={`group/datalist overflow-hidden ${fullWidth && 'col-span-2'}`}>
      <div className="relative flex items-center justify-between gap-6">
        <CardHeader className="analytics-phone:p-4">
          <CardTitle className="flex items-center gap-1.5 text-lg">
            <LucideIcon.Mail size={16} strokeWidth={1.5} />
            Newsletter performance
          </CardTitle>
        </CardHeader>
        {!isNewsletterDataHidden && (
          <Button
            className="absolute right-6 translate-x-10 opacity-0 transition-all duration-300 group-hover/datalist:translate-x-0 group-hover/datalist:opacity-100 focus-visible:translate-x-0 focus-visible:opacity-100 analytics-phone:right-4 analytics-phone:translate-x-0"
            size="sm"
            variant="subtle"
            onClick={() => {
              navigate(`/posts/analytics/${postId}/newsletter`);
            }}
          >
            View more →
          </Button>
        )}
      </div>
      {isNewsletterStatsLoading ? (
        <CardContent className="analytics-phone:px-4 analytics-phone:pb-4">
          <div className="mx-auto flex min-h-[250px] items-center justify-center xl:size-full">
            <BarChartLoadingIndicator />
          </div>
        </CardContent>
      ) : (
        <CardContent className="analytics-phone:px-4 analytics-phone:pb-4">
          <PendingSendEmpty
            className={cn(fullWidth && 'grid gap-6 md:grid-cols-2 md:gap-0')}
            description="You'll see opens and clicks here once it finishes"
            title="Your newsletter is being sent"
          >
            <div className={cn(fullWidth && 'md:border-r md:pr-6')}>
              <div className="grid grid-cols-2 gap-6 analytics-phone:gap-4">
                <KpiCardHeader className="group relative flex grow flex-row items-start justify-between gap-5 border-none px-0 pt-0">
                  <div className="flex grow flex-col gap-1.5 border-none pb-0">
                    <KpiCardHeaderLabel color="var(--chart-blue)">Open rate</KpiCardHeaderLabel>
                    <KpiCardHeaderValue
                      // diffDirection={'up'}
                      // diffTooltip={'Better than the average'}
                      // diffValue={1.45}
                      value={formatPercentage(stats.openedRate)}
                    />
                  </div>
                </KpiCardHeader>
                <KpiCardHeader className="group relative flex grow flex-row items-start justify-between gap-5 border-none px-0 pt-0">
                  <div className="flex grow flex-col gap-1.5 border-none pb-0">
                    <KpiCardHeaderLabel color="var(--chart-teal)">Click rate</KpiCardHeaderLabel>
                    <KpiCardHeaderValue
                      // diffDirection={'up'}
                      // diffTooltip={'Better than the average'}
                      // diffValue={1.45}
                      value={formatPercentage(stats.clickedRate)}
                    />
                  </div>
                </KpiCardHeader>
              </div>
              {!fullWidth && <Separator />}
              <div className="mx-auto my-6 h-[240px] analytics-phone:my-4">
                <NewsletterRadialChart
                  className="pointer-events-none aspect-square h-[240px]"
                  config={commonChartConfig}
                  data={commonChartData}
                  tooltip={false}
                />
              </div>
            </div>

            <div className={cn(fullWidth && 'border-t pt-6 md:border-t-0 md:pt-0 md:pl-6')}>
              {!fullWidth && <Separator />}
              <div className={fullWidth ? '' : 'pt-3'}>
                <div
                  className={`flex items-center justify-between gap-3 ${fullWidth ? 'pb-3' : 'py-3'}`}
                >
                  <span className="font-medium text-muted-foreground">
                    Top clicked links in this email
                  </span>
                  <HTable>Members</HTable>
                </div>

                {topLinks.length > 0 ? (
                  <DataList className="">
                    <DataListBody>
                      {topLinks.slice(0, fullWidth ? 10 : 5).map((link) => {
                        const percentage =
                          stats.clicked > 0 ? Math.min(link.count / stats.clicked, 1) : 0;
                        return (
                          <DataListRow key={link.link.link_id}>
                            <DataListBar
                              style={{
                                width: `${percentage ? Math.round(percentage * 100) : 0}%`,
                              }}
                            />
                            <DataListItemContent>
                              <div className="flex items-center space-x-2 overflow-hidden">
                                <LucideIcon.Link
                                  className="shrink-0 text-muted-foreground"
                                  size={16}
                                  strokeWidth={1.5}
                                />
                                <a
                                  className="block truncate font-medium hover:underline"
                                  href={link.link.to}
                                  rel="noreferrer"
                                  target="_blank"
                                  title={link.link.to}
                                >
                                  {cleanTrackedUrl(link.link.to, true)}
                                </a>
                              </div>
                            </DataListItemContent>
                            <DataListItemValue>
                              <DataListItemValueAbs>
                                {formatNumber(link.count || 0)}
                              </DataListItemValueAbs>
                              <DataListItemValuePerc>
                                {formatPercentage(percentage)}
                              </DataListItemValuePerc>
                            </DataListItemValue>
                          </DataListRow>
                        );
                      })}
                    </DataListBody>
                  </DataList>
                ) : (
                  <div className="py-20 text-center text-sm text-muted-foreground analytics-phone:px-4 analytics-phone:py-12">
                    You have no links in your post.
                  </div>
                )}
              </div>
            </div>
            {/* <Button variant='outline' onClick={() => {
                        navigate(`/posts/analytics/${postId}/newsletter`);
                    }}>
                        View all
                        <LucideIcon.ArrowRight />
                    </Button> */}
          </PendingSendEmpty>
        </CardContent>
      )}
    </Card>
  );
};

export default NewsletterOverview;
