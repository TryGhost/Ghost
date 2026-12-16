import React from 'react';
import { TableCell, TableRow } from '@tryghost/shade/components';
import { centsToDollars } from '@/shared/analytics/chart-helpers';
import { cn, formatNumber } from '@tryghost/shade/utils';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';

export const compactGrowthTable =
  'max-lg:@max-[800px]/growth:block max-lg:@max-[800px]/growth:[&_tbody]:block max-lg:@max-[800px]/growth:[&_tfoot]:block max-lg:@max-[800px]/growth:[&_tr:has(>[colspan])]:block max-lg:@max-[800px]/growth:[&_[colspan]]:block max-lg:@max-[800px]/growth:[&_[colspan]]:w-full';
export const compactGrowthRow =
  'max-lg:@max-[800px]/growth:shade-row-stacked max-lg:@max-[800px]/growth:grid max-lg:@max-[800px]/growth:grid-cols-3 max-lg:@max-[800px]/growth:gap-x-4 max-lg:@max-[800px]/growth:gap-y-3 max-lg:@max-[800px]/growth:py-4 max-lg:@max-[800px]/growth:first:pt-2 max-lg:@max-[800px]/growth:last:pb-0';

export const compactGrowthSource =
  'max-lg:@max-[800px]/growth:items-start max-lg:@max-[800px]/growth:gap-1.5 max-lg:@max-[800px]/growth:leading-snug max-lg:@max-[800px]/growth:[&>img]:mt-[calc((1lh-1rem)/2-3px)] max-lg:@max-[800px]/growth:[&>img]:shrink-0 max-lg:@max-[800px]/growth:[&>svg]:mt-[calc((1lh-1rem)/2-3px)] max-lg:@max-[800px]/growth:[&>svg]:shrink-0';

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
          'max-lg:@max-[800px]/growth:min-w-0 max-lg:@max-[800px]/growth:p-0 max-lg:@max-[800px]/growth:text-left max-lg:@max-[800px]/growth:whitespace-normal',
      )}
    >
      {mobile && (
        <span className="mb-0.5 block font-sans text-muted-foreground lg:hidden @[800px]/growth:hidden">
          {label}
        </span>
      )}
      {children}
    </TableCell>
  );
}

interface GrowthRowProps {
  admin7Design: boolean;
  mobile: boolean;
  paidMembersEnabled?: boolean;
  currencySymbol: string;
  source?: boolean;
  data: { free_members: number; paid_members: number; mrr: number };
  children: React.ReactNode;
}

export function GrowthRow({
  admin7Design,
  mobile,
  paidMembersEnabled,
  currencySymbol,
  source,
  data,
  children,
}: GrowthRowProps) {
  const Metric = admin7Design ? GrowthMetric : GrowthMetricCell;
  const sign = (value: number) => (value > 0 || (source && !admin7Design) ? '+' : '');
  return (
    <TableRow
      className={
        admin7Design
          ? 'h-11 @max-[680px]/growth:grid @max-[680px]/growth:h-auto @max-[680px]/growth:grid-cols-3 @max-[680px]/growth:gap-2 @max-[680px]/growth:shade-row-stacked @max-[680px]/growth:py-3 @max-[680px]/growth:[&>td]:p-0 @max-[680px]/growth:[&>td:first-child]:col-span-full'
          : cn('last:border-none', mobile && compactGrowthRow)
      }
    >
      {children}
      <Metric label="Free members">
        {sign(data.free_members)}
        {formatNumber(data.free_members)}
      </Metric>
      {paidMembersEnabled && (
        <>
          <Metric label="Paid members">
            {sign(data.paid_members)}
            {formatNumber(data.paid_members)}
          </Metric>
          <Metric label="MRR impact">
            {sign(data.mrr)}
            {currencySymbol}
            {formatNumber(centsToDollars(data.mrr))}
          </Metric>
        </>
      )}
    </TableRow>
  );
}

function GrowthMetric({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <TableCell className="text-right text-base tabular-nums @max-[680px]/growth:min-w-0 @max-[680px]/growth:text-left @max-[680px]/growth:wrap-anywhere">
      <span className="mb-1 block text-sm text-muted-foreground @[680px]/growth:hidden">
        {label}
      </span>
      {children}
    </TableCell>
  );
}
