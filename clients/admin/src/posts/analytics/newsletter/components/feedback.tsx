import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import { cn } from '@tryghost/shade/utils';
import { mobileAnalyticsViewAll } from '@/shared/analytics/compact-data-list';
import {
  Avatar,
  AvatarFallback,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Separator,
  SimplePagination,
  SimplePaginationNavigation,
  SimplePaginationNextButton,
  SimplePaginationPreviousButton,
  SkeletonTable,
  Tabs,
  TabsList,
  TabsTrigger,
} from '@tryghost/shade/components';
import { TrafficSectionHeader } from '@/shared/analytics/visitor-table';
import { HTable } from '@tryghost/shade/primitives';
import {
  LucideIcon,
  formatPercentage,
  formatTimestamp,
  stringToTonalAvatarClasses,
  useSimplePagination,
} from '@tryghost/shade/utils';
import { formatMemberName, getMemberInitials } from '@/members/api';
import { useNavigate, useParams } from '@tryghost/admin-x-framework';
import { usePostFeedback } from '@/posts/analytics/hooks/use-post-feedback';
import { useState } from 'react';
import PendingSendEmpty from '@/posts/analytics/email-sending-status/pending-send-empty';
import { useEmailSendingStatusContext } from '@/posts/analytics/email-sending-status/email-sending-status-context';
import { usePostAnalytics } from '@/posts/analytics/providers/post-analytics-context';

interface FeedbackProps {
  feedbackStats: {
    positiveFeedback: number;
    negativeFeedback: number;
    totalFeedback: number;
  };
}

const Feedback: React.FC<FeedbackProps> = ({ feedbackStats }) => {
  const admin7Design = useFeatureFlag('admin7Design');
  const mobile = useFeatureFlag('admin7Mobile');
  const { postId } = useParams();
  const navigate = useNavigate();
  const { isNewsletterDataHidden } = useEmailSendingStatusContext();
  const [activeFeedbackTab, setActiveFeedbackTab] = useState<'positive' | 'negative'>('positive');
  const ITEMS_PER_PAGE = 9;

  // Get detailed feedback data for the active tab (all data, not limited)
  const score = activeFeedbackTab === 'positive' ? 1 : 0;
  const { post } = usePostAnalytics();
  const { feedback, isLoading: isFeedbackLoading } = usePostFeedback(
    postId || '',
    score,
    post?.email,
  );

  // Pagination for feedback
  const {
    totalPages,
    paginatedData: paginatedFeedback,
    nextPage,
    previousPage,
    hasNextPage,
    hasPreviousPage,
  } = useSimplePagination({
    data: feedback,
    itemsPerPage: ITEMS_PER_PAGE,
  });

  const isLoading = isFeedbackLoading;
  const hasFeedback = !!paginatedFeedback?.length;
  const FeedbackRow = admin7Design ? Button : 'div';

  return (
    <Card
      className={
        admin7Design ? '@container/feedback min-w-0' : mobile ? '@container/feedback' : undefined
      }
      data-testid="newsletter-feedback-card"
      variant={admin7Design ? 'plain' : undefined}
    >
      {admin7Design ? (
        <TrafficSectionHeader title="Feedback" />
      ) : (
        <CardHeader className={cn('pb-5', mobile && 'max-sm:p-4')}>
          <CardTitle>Feedback</CardTitle>
          <CardDescription>What did your readers think?</CardDescription>
        </CardHeader>
      )}
      {isNewsletterDataHidden ? (
        <CardContent className={admin7Design ? 'border-b-0' : cn('pb-3', mobile && 'max-sm:px-4')}>
          <PendingSendEmpty
            description="Once the first responses are recorded, they'll show here"
            title="No feedback data available"
          />
        </CardContent>
      ) : feedbackStats.totalFeedback > 0 ? (
        <CardContent className={admin7Design ? 'border-b-0' : cn('pb-3', mobile && 'max-sm:px-4')}>
          <PendingSendEmpty
            description="Once the first responses are recorded, they'll show here"
            title="No feedback data available"
          >
            <div
              className={
                admin7Design
                  ? 'flex h-9 items-center justify-between gap-2'
                  : 'flex items-center justify-between gap-3'
              }
            >
              <Tabs
                className={admin7Design ? undefined : 'pb-3'}
                defaultValue="positive"
                value={activeFeedbackTab}
                variant="button-sm"
                onValueChange={(value) => setActiveFeedbackTab(value as 'positive' | 'negative')}
              >
                <TabsList className="gap-1">
                  <TabsTrigger className="h-7" value="positive">
                    <div className={cn('flex items-center gap-1', !admin7Design && 'text-xs')}>
                      <LucideIcon.ThumbsUp size={14} strokeWidth={1.25} />
                      <span
                        className={
                          admin7Design
                            ? '@max-[390px]/feedback:sr-only'
                            : 'hidden font-medium sm:visible! sm:inline!'
                        }
                      >
                        More like this
                      </span>
                      <span className="font-semibold tracking-tight">
                        {formatPercentage(
                          feedbackStats.positiveFeedback / feedbackStats.totalFeedback,
                        )}
                      </span>
                    </div>
                  </TabsTrigger>
                  <TabsTrigger className="h-7" value="negative">
                    <div className={cn('flex items-center gap-1', !admin7Design && 'text-xs')}>
                      <LucideIcon.ThumbsDown size={14} strokeWidth={1.25} />
                      <span
                        className={
                          admin7Design
                            ? '@max-[390px]/feedback:sr-only'
                            : 'hidden font-medium sm:visible! sm:inline!'
                        }
                      >
                        Less like this
                      </span>
                      <span className="font-semibold tracking-tight">
                        {formatPercentage(
                          feedbackStats.negativeFeedback / feedbackStats.totalFeedback,
                        )}
                      </span>
                    </div>
                  </TabsTrigger>
                </TabsList>
              </Tabs>
              {(!admin7Design || (!isLoading && hasFeedback)) && (
                <HTable
                  className={
                    admin7Design
                      ? 'mr-2 @max-[315px]/feedback:hidden'
                      : 'mr-2 mb-3 lg:hidden xl:visible! xl:block!'
                  }
                >
                  Date
                </HTable>
              )}
            </div>
            {!admin7Design && <Separator />}
            {isLoading ? (
              <SkeletonTable className="mt-3" lines={3} />
            ) : hasFeedback ? (
              <div
                className={
                  admin7Design
                    ? 'flex w-full flex-col'
                    : cn('flex w-full flex-col py-3', mobile && 'max-sm:pb-1')
                }
              >
                {paginatedFeedback.map((item) => (
                  <FeedbackRow
                    key={item.id}
                    className={cn(
                      admin7Design
                        ? 'flex h-10 w-full min-w-0 justify-between gap-3 rounded-none px-2 text-base font-normal'
                        : 'flex h-10 w-full items-center justify-between gap-3 rounded-sm border-none px-2 text-sm hover:cursor-pointer hover:bg-accent',
                      !admin7Design &&
                        mobile &&
                        'max-lg:@max-[600px]/feedback:px-0 max-lg:@max-[600px]/feedback:hover:bg-transparent',
                    )}
                    variant={admin7Design ? 'ghost' : undefined}
                    onClick={() => {
                      navigate(`/members/${item.member.id}`);
                    }}
                  >
                    <span
                      className={cn(
                        'flex items-center gap-2 font-medium',
                        admin7Design && 'min-w-0 text-md',
                        mobile && 'max-lg:@max-[600px]/feedback:min-w-0',
                      )}
                    >
                      <Avatar className={cn('size-7', (admin7Design || mobile) && 'shrink-0')}>
                        {item.member?.avatar_image && (
                          <img
                            className="absolute aspect-square size-full"
                            src={item.member?.avatar_image}
                          />
                        )}
                        <AvatarFallback
                          className={stringToTonalAvatarClasses(formatMemberName(item.member))}
                        >
                          {getMemberInitials(item.member)}
                        </AvatarFallback>
                      </Avatar>
                      <span
                        className={
                          admin7Design
                            ? 'truncate'
                            : mobile
                              ? 'max-lg:@max-[600px]/feedback:truncate'
                              : undefined
                        }
                      >
                        {formatMemberName(item.member)}
                      </span>
                    </span>
                    <span
                      className={cn(
                        'whitespace-nowrap text-muted-foreground',
                        admin7Design && 'shrink-0 tabular-nums',
                        mobile && 'max-lg:@max-[600px]/feedback:shrink-0',
                      )}
                    >
                      {formatTimestamp(item.created_at)}
                    </span>
                  </FeedbackRow>
                ))}
              </div>
            ) : (
              <div className="flex h-full items-center justify-center py-8 text-center text-sm text-muted-foreground">
                <div>
                  No {activeFeedbackTab === 'positive' ? 'positive' : 'negative'} feedback yet
                </div>
              </div>
            )}
          </PendingSendEmpty>
        </CardContent>
      ) : (
        <CardContent
          className={cn(
            'flex grow flex-col items-center justify-center text-center text-sm text-muted-foreground',
            admin7Design && 'border-b-0 py-12',
          )}
        >
          <div>No members have given feedback yet</div>
          <div>When someone does, you&apos;ll see their response here.</div>
        </CardContent>
      )}
      {feedbackStats.totalFeedback > 0 && !isNewsletterDataHidden && (
        <CardFooter
          className={admin7Design ? 'pt-3 pb-0' : cn('grow-0', mobile && 'max-sm:px-4 max-sm:pb-4')}
        >
          <div className="flex w-full items-center justify-between gap-3">
            <Button
              className={!admin7Design && mobile ? mobileAnalyticsViewAll : undefined}
              variant={admin7Design ? 'ghost' : 'subtle'}
              onClick={() => {
                const positiveFilter = `(feedback.post_id:'${postId}'+feedback.score:1)`;
                const negativeFilter = `(feedback.post_id:'${postId}'+feedback.score:0)`;
                const positiveFilterParam = `${encodeURIComponent(positiveFilter)}&post=${postId}`;
                const negativeFilterParam = `${encodeURIComponent(negativeFilter)}&post=${postId}`;

                navigate(
                  `/members?filter=${activeFeedbackTab === 'positive' ? positiveFilterParam : negativeFilterParam}`,
                );
              }}
            >
              View all
              {admin7Design ? <LucideIcon.ArrowRight /> : <LucideIcon.TableOfContents />}
            </Button>
            {totalPages > 1 && (
              <SimplePagination className="pb-0">
                <SimplePaginationNavigation>
                  <SimplePaginationPreviousButton
                    disabled={!hasPreviousPage}
                    onClick={previousPage}
                  />
                  <SimplePaginationNextButton disabled={!hasNextPage} onClick={nextPage} />
                </SimplePaginationNavigation>
              </SimplePagination>
            )}
          </div>
        </CardFooter>
      )}
    </Card>
  );
};

export default Feedback;
