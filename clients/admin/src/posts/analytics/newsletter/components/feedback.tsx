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

  return (
    <Card
      className={mobile ? '@container/feedback' : undefined}
      data-testid="newsletter-feedback-card"
    >
      <CardHeader className={cn('pb-5', mobile && 'max-sm:p-4')}>
        <CardTitle>Feedback</CardTitle>
        <CardDescription>What did your readers think?</CardDescription>
      </CardHeader>
      {isNewsletterDataHidden ? (
        <CardContent className={cn('pb-3', mobile && 'max-sm:px-4')}>
          <PendingSendEmpty
            description="Once the first responses are recorded, they'll show here"
            title="No feedback data available"
          />
        </CardContent>
      ) : feedbackStats.totalFeedback > 0 ? (
        <CardContent className={cn('pb-3', mobile && 'max-sm:px-4')}>
          <PendingSendEmpty
            description="Once the first responses are recorded, they'll show here"
            title="No feedback data available"
          >
            <div className="flex items-center justify-between gap-3">
              <Tabs
                className="pb-3"
                defaultValue="positive"
                value={activeFeedbackTab}
                variant="button-sm"
                onValueChange={(value) => setActiveFeedbackTab(value as 'positive' | 'negative')}
              >
                <TabsList className="gap-1">
                  <TabsTrigger className="h-7" value="positive">
                    <div className="flex items-center gap-1 text-xs">
                      <LucideIcon.ThumbsUp size={14} strokeWidth={1.25} />
                      <span className="hidden font-medium sm:visible! sm:inline!">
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
                    <div className="flex items-center gap-1 text-xs">
                      <LucideIcon.ThumbsDown size={14} strokeWidth={1.25} />
                      <span className="hidden font-medium sm:visible! sm:inline!">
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
              <HTable className="mr-2 mb-3 lg:hidden xl:visible! xl:block!">Date</HTable>
            </div>
            <Separator />
            {isLoading ? (
              <SkeletonTable className="mt-3" lines={3} />
            ) : paginatedFeedback && paginatedFeedback.length > 0 ? (
              <div className={cn('flex w-full flex-col py-3', mobile && 'max-sm:pb-1')}>
                {paginatedFeedback.map((item) => (
                  <div
                    key={item.id}
                    className={cn(
                      'flex h-10 w-full items-center justify-between gap-3 rounded-sm border-none px-2 text-sm hover:cursor-pointer hover:bg-accent',
                      mobile &&
                        'max-lg:@max-[600px]/feedback:px-0 max-lg:@max-[600px]/feedback:hover:bg-transparent',
                    )}
                    onClick={() => {
                      navigate(`/members/${item.member.id}`);
                    }}
                  >
                    <div
                      className={cn(
                        'flex items-center gap-2 font-medium',
                        mobile && 'max-lg:@max-[600px]/feedback:min-w-0',
                      )}
                    >
                      <Avatar className={cn('size-7', mobile && 'shrink-0')}>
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
                        className={mobile ? 'max-lg:@max-[600px]/feedback:truncate' : undefined}
                      >
                        {formatMemberName(item.member)}
                      </span>
                    </div>
                    <div
                      className={cn(
                        'whitespace-nowrap text-muted-foreground',
                        mobile && 'max-lg:@max-[600px]/feedback:shrink-0',
                      )}
                    >
                      {formatTimestamp(item.created_at)}
                    </div>
                  </div>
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
        <CardContent className="flex grow flex-col items-center justify-center text-center text-sm text-muted-foreground">
          <div>No members have given feedback yet</div>
          <div>When someone does, you&apos;ll see their response here.</div>
        </CardContent>
      )}
      {feedbackStats.totalFeedback > 0 && !isNewsletterDataHidden && (
        <CardFooter className={cn('grow-0', mobile && 'max-sm:px-4 max-sm:pb-4')}>
          <div className="flex w-full items-center justify-between gap-3">
            <Button
              className={mobile ? mobileAnalyticsViewAll : undefined}
              variant="subtle"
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
              <LucideIcon.TableOfContents />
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
