import SortButton from '@/analytics/views/stats/components/sort-button';
import SortMenu from '@/analytics/views/stats/components/sort-menu';
import {
  GrowthMetricCell,
  compactGrowthRow,
  compactGrowthTable,
} from '@/shared/analytics/growth-table';
import { Table, TableCell, TableHead, TableHeader, TableRow } from '@tryghost/shade/components';
import type { ReactNode } from 'react';
import { cn, formatNumber } from '@tryghost/shade/utils';
import { centsToDollars } from '@/shared/analytics/chart-helpers';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';

export type GrowthSortOrder =
  | 'free_members desc'
  | 'paid_members desc'
  | 'mrr desc'
  | 'source desc';

type GrowthSortProps = {
  sortBy: GrowthSortOrder;
  setSortBy: (value: GrowthSortOrder) => void;
  paidMembersEnabled: boolean | undefined;
};

const metrics = [
  { value: 'free_members desc', label: 'Most free members', column: 'Free members' },
  { value: 'paid_members desc', label: 'Most paid members', column: 'Paid members' },
  { value: 'mrr desc', label: 'Highest MRR impact', column: 'MRR impact' },
] as const;

export function GrowthSortControl({ sortBy, setSortBy, paidMembersEnabled }: GrowthSortProps) {
  const admin7Design = useFeatureFlag('admin7Design');
  if (!paidMembersEnabled) {
    return null;
  }
  return (
    <SortMenu
      options={[...metrics]}
      selectTriggerClassName={
        admin7Design
          ? '@max-[450px]/growth:hidden @[680px]/growth:hidden'
          : 'lg:hidden max-lg:@max-[400px]/growth:hidden @[800px]/growth:hidden'
      }
      sheetTriggerClassName={
        admin7Design ? '@[450px]/growth:hidden' : 'lg:hidden @[400px]/growth:hidden'
      }
      title="Sort growth"
      value={sortBy}
      onValueChange={setSortBy}
    />
  );
}

type GrowthTableProps = GrowthSortProps & {
  firstColumn: ReactNode;
  children: ReactNode;
  sheet?: boolean;
};

export function GrowthTable({
  firstColumn,
  paidMembersEnabled,
  sortBy,
  setSortBy,
  children,
  sheet,
}: GrowthTableProps) {
  const admin7Design = useFeatureFlag('admin7Design');
  const mobile = useFeatureFlag('admin7Mobile');
  return (
    <Table
      className={
        admin7Design
          ? 'table-fixed @max-[680px]/growth:block @max-[680px]/growth:[&_[colspan]]:block @max-[680px]/growth:[&_[colspan]]:w-full @max-[680px]/growth:[&_tbody]:block @max-[680px]/growth:[&_tfoot]:block @max-[680px]/growth:[&_tr:has(>[colspan])]:block'
          : mobile
            ? compactGrowthTable
            : undefined
      }
    >
      <TableHeader
        className={
          admin7Design
            ? '@max-[680px]/growth:hidden'
            : mobile
              ? 'max-lg:@max-[800px]/growth:hidden'
              : undefined
        }
      >
        <TableRow
          className={!admin7Design && !sheet ? '[&>th]:h-auto [&>th]:pt-0 [&>th]:pb-2' : undefined}
          interactive={false}
        >
          <TableHead
            className={admin7Design ? 'h-11' : !sheet ? 'min-w-[320px] pl-0' : undefined}
            scope="col"
          >
            {firstColumn}
          </TableHead>
          {metrics.slice(0, paidMembersEnabled ? 3 : 1).map(({ value, column }) => (
            <TableHead
              key={value}
              aria-sort={value === sortBy && paidMembersEnabled ? 'descending' : undefined}
              className={cn(
                'text-right',
                admin7Design ? 'w-[clamp(140px,14vw,176px)]' : sheet ? 'w-[110px]' : 'w-[140px]',
              )}
              scope="col"
            >
              {paidMembersEnabled || (!admin7Design && sheet) ? (
                <SortButton activeSortBy={sortBy} setSortBy={setSortBy} sortBy={value}>
                  {column}
                </SortButton>
              ) : (
                column
              )}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      {children}
    </Table>
  );
}

interface GrowthRowProps {
  admin7Design: boolean;
  mobile: boolean;
  paidMembersEnabled?: boolean;
  currencySymbol: string;
  source?: boolean;
  data: { free_members: number; paid_members: number; mrr: number };
  children: ReactNode;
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
          ? 'h-(--list-table-row-height) @max-[680px]/growth:grid @max-[680px]/growth:h-auto @max-[680px]/growth:grid-cols-3 @max-[680px]/growth:gap-x-2 @max-[680px]/growth:gap-y-3 @max-[680px]/growth:shade-row-stacked @max-[680px]/growth:py-4 @max-[680px]/growth:[&>td]:p-0 @max-[680px]/growth:[&>td:first-child]:col-span-full'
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

function GrowthMetric({ label, children }: { label: string; children: ReactNode }) {
  return (
    <TableCell className="text-right text-base tabular-nums @max-[680px]/growth:min-w-0 @max-[680px]/growth:text-left @max-[680px]/growth:wrap-anywhere">
      <span className="mb-1 block text-sm text-muted-foreground @[680px]/growth:hidden">
        {label}
      </span>
      {children}
    </TableCell>
  );
}
