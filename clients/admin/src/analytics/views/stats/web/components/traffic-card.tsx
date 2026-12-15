import type { ReactNode } from 'react';
import { TrafficSectionHeader } from './visitor-table';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import {
  AnalyticsSheetContent as SheetContent,
  AnalyticsSheetHeader as SheetHeader,
  mobileAnalyticsViewAll,
} from '@/shared/analytics/compact-data-list';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Separator,
  Sheet,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from '@tryghost/shade/components';
import { cn, LucideIcon } from '@tryghost/shade/utils';

interface TrafficCardProps {
  admin7Design: boolean;
  testId: string;
  title: string;
  description: string;
  contentFilter?: ReactNode;
  children: ReactNode;
  sheetTitle?: string;
  fullTable?: ReactNode;
}

export function TrafficCard({
  admin7Design,
  testId,
  title,
  description,
  contentFilter,
  children,
  sheetTitle = title,
  fullTable,
}: TrafficCardProps) {
  const mobile = useFeatureFlag('admin7Mobile');

  return (
    <Card
      className="group/datalist min-w-0"
      data-testid={testId}
      variant={admin7Design ? 'plain' : 'outline'}
    >
      {admin7Design ? (
        <TrafficSectionHeader title={contentFilter ?? title} />
      ) : (
        <div
          className={cn(
            'flex items-center justify-between gap-6 px-6 pt-6 pb-5',
            mobile && 'max-sm:items-start max-sm:gap-3 max-sm:p-4',
          )}
        >
          <CardHeader className="p-0">
            <CardTitle>{title}</CardTitle>
            <CardDescription className={mobile ? 'max-sm:text-pretty' : undefined}>
              {description}
            </CardDescription>
          </CardHeader>
        </div>
      )}
      <CardContent
        className={
          admin7Design ? 'border-b-0' : cn('overflow-hidden', mobile && 'max-sm:px-4 max-sm:pb-4')
        }
      >
        {!admin7Design && (
          <>
            <div
              className={cn(
                'mb-2 flex items-center justify-between',
                contentFilter ? mobile && 'max-sm:flex-wrap max-sm:gap-2' : 'h-6',
              )}
            >
              {contentFilter ?? (
                <span className="column-label text-xs font-medium tracking-wide text-muted-foreground uppercase">
                  Source
                </span>
              )}
              <div
                className={cn(
                  'column-label text-xs font-medium tracking-wide text-muted-foreground uppercase',
                  mobile && 'max-sm:ml-auto',
                )}
              >
                Visitors
              </div>
            </div>
            <Separator />
          </>
        )}
        {children}
      </CardContent>

      {fullTable && (
        <CardFooter
          className={admin7Design ? 'py-3 pb-0' : mobile ? 'max-sm:px-4 max-sm:pb-4' : undefined}
        >
          <Sheet>
            <SheetTrigger asChild>
              <Button
                aria-label={admin7Design ? `View all ${sheetTitle.toLowerCase()}` : undefined}
                className={!admin7Design && mobile ? mobileAnalyticsViewAll : undefined}
                variant={admin7Design ? 'ghost' : 'subtle'}
              >
                View all {admin7Design ? <LucideIcon.ArrowRight /> : <LucideIcon.TableOfContents />}
              </Button>
            </SheetTrigger>
            <SheetContent className="overflow-y-auto pt-0 sm:max-w-[420px]">
              <SheetHeader className="sticky top-0 z-40 -mx-6 bg-surface-elevated/60 p-6 backdrop-blur">
                <SheetTitle>{sheetTitle}</SheetTitle>
                <SheetDescription>{description}</SheetDescription>
              </SheetHeader>
              <div className="group/datalist">{fullTable}</div>
            </SheetContent>
          </Sheet>
        </CardFooter>
      )}
    </Card>
  );
}
