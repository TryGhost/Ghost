import React from 'react';
import { TableCell } from '@tryghost/shade/components';
import { cn } from '@tryghost/shade/utils';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';

export const compactGrowthTable =
  '@max-[800px]/growth:block @max-[800px]/growth:[&_tbody]:block @max-[800px]/growth:[&_tfoot]:block @max-[800px]/growth:[&_tr:has(>[colspan])]:block @max-[800px]/growth:[&_[colspan]]:block @max-[800px]/growth:[&_[colspan]]:w-full';
export const compactGrowthRow =
  '@max-[800px]/growth:grid @max-[800px]/growth:grid-cols-3 @max-[800px]/growth:gap-x-4 @max-[800px]/growth:gap-y-3 @max-[800px]/growth:py-4 @max-[800px]/growth:first:pt-2 @max-[800px]/growth:last:pb-0';

export const compactGrowthSource =
  '@max-[800px]/growth:items-start @max-[800px]/growth:gap-1.5 @max-[800px]/growth:leading-snug @max-[800px]/growth:[&>img]:mt-[calc((1lh-1rem)/2-3px)] @max-[800px]/growth:[&>img]:shrink-0 @max-[800px]/growth:[&>svg]:mt-[calc((1lh-1rem)/2-3px)] @max-[800px]/growth:[&>svg]:shrink-0';

export function GrowthMetricCell({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  const mobile = useFeatureFlag('admin7Mobile');
  return (
    <TableCell
      className={cn(
        'text-right font-mono text-sm',
        mobile &&
          '@max-[800px]/growth:min-w-0 @max-[800px]/growth:p-0 @max-[800px]/growth:text-left @max-[800px]/growth:whitespace-normal',
      )}
    >
      {mobile && (
        <span className="mb-0.5 block font-sans text-muted-foreground @[800px]/growth:hidden">
          {label}
        </span>
      )}
      {children}
    </TableCell>
  );
}
