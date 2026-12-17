import SortButton from '@/analytics/views/stats/components/sort-button';
import SortMenu from '@/analytics/views/stats/components/sort-menu';
import { compactGrowthTable } from '@/shared/analytics/growth-table';
import { Table, TableHead, TableHeader, TableRow } from '@tryghost/shade/components';
import type { ReactNode } from 'react';
import { cn } from '@tryghost/shade/utils';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';

export { GrowthRow } from '@/shared/analytics/growth-table';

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
            ? 'group-has-[[data-table-empty]]/ranking:hidden @max-[680px]/growth:hidden'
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
            className={admin7Design ? 'h-9' : !sheet ? 'min-w-[320px] pl-0' : undefined}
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
