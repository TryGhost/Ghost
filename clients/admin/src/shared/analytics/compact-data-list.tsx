import React from 'react';
import {
  DataList,
  DataListBar,
  DataListBody,
  DataListItemContent,
  DataListItemValue,
  DataListRow,
  SheetContent,
  SheetHeader,
} from '@tryghost/shade/components';
import { cn, useIsMobile } from '@tryghost/shade/utils';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';

export const mobileAnalyticsViewAll =
  'max-sm:px-0 max-sm:border-transparent max-sm:bg-transparent max-sm:shadow-none max-sm:hover:bg-transparent! max-sm:active:bg-transparent! max-sm:aria-expanded:bg-transparent! max-sm:active:shadow-none!';

export function AnalyticsDataList(props: React.ComponentProps<typeof DataList>) {
  const mobile = useFeatureFlag('admin7Mobile');
  return (
    <DataList
      {...props}
      className={cn(
        props.className,
        mobile && '@container/traffic max-lg:@max-[800px]/traffic:[&>.column-label]:px-0',
      )}
    />
  );
}

export const AnalyticsDataListBody = DataListBody;

export function AnalyticsDataListRow(props: React.ComponentProps<typeof DataListRow>) {
  const mobile = useFeatureFlag('admin7Mobile');
  return (
    <DataListRow
      {...props}
      className={cn(
        props.className,
        mobile &&
          'max-lg:@max-[800px]/traffic:grid max-lg:@max-[800px]/traffic:grid-cols-[minmax(0,1fr)_auto] max-lg:@max-[800px]/traffic:items-center max-lg:@max-[800px]/traffic:gap-3 max-lg:@max-[800px]/traffic:before:hidden max-lg:@max-[800px]/traffic:hover:bg-transparent!',
      )}
    />
  );
}

export function AnalyticsDataListBar(props: React.ComponentProps<typeof DataListBar>) {
  const mobile = useFeatureFlag('admin7Mobile');
  return (
    <DataListBar
      {...props}
      className={cn(
        props.className,
        mobile &&
          'max-lg:@max-[800px]/traffic:pointer-events-none max-lg:@max-[800px]/traffic:bg-state-info/10!',
      )}
    />
  );
}

export function AnalyticsDataListItemContent(
  props: React.ComponentProps<typeof DataListItemContent>,
) {
  const mobile = useFeatureFlag('admin7Mobile');
  return (
    <DataListItemContent
      {...props}
      className={cn(
        props.className,
        mobile &&
          'max-lg:@max-[800px]/traffic:max-w-none! max-lg:@max-[800px]/traffic:[&_.truncate>*>span]:truncate max-lg:@max-[800px]/traffic:[&_a]:hover:no-underline max-lg:@max-[800px]/traffic:[&_img]:shrink-0 max-lg:@max-[800px]/traffic:[&_svg]:shrink-0',
      )}
    />
  );
}

export function AnalyticsDataListItemValue(props: React.ComponentProps<typeof DataListItemValue>) {
  const mobile = useFeatureFlag('admin7Mobile');
  return (
    <DataListItemValue
      {...props}
      className={cn(
        props.className,
        mobile &&
          'max-lg:@max-[800px]/traffic:whitespace-nowrap max-lg:@max-[800px]/traffic:[&>[data-type=value-abs]]:translate-x-0! max-lg:@max-[800px]/traffic:[&>[data-type=value-abs]]:transition-none max-lg:@max-[800px]/traffic:[&>[data-type=value-perc]]:hidden',
      )}
    />
  );
}

export function AnalyticsSheetContent(props: React.ComponentProps<typeof SheetContent>) {
  const mobile = useFeatureFlag('admin7Mobile');
  const isMobile = useIsMobile();
  const bottom = mobile && isMobile;
  return (
    <SheetContent
      {...props}
      className={cn(
        props.className,
        bottom &&
          'max-h-[85dvh] w-auto max-w-none overflow-y-auto overscroll-contain px-4 pt-0 sm:max-w-none',
      )}
      side={bottom ? 'bottom' : props.side}
    />
  );
}

export function AnalyticsSheetHeader(props: React.ComponentProps<typeof SheetHeader>) {
  const mobile = useFeatureFlag('admin7Mobile');
  const isMobile = useIsMobile();
  return (
    <SheetHeader
      {...props}
      className={cn(props.className, mobile && isMobile && '-mx-4 px-4 py-6 pr-10 text-left')}
    />
  );
}
