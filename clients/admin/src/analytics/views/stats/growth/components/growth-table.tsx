import SortMenu from '@/analytics/views/stats/components/sort-menu';

export type GrowthSortOrder =
  | 'free_members desc'
  | 'paid_members desc'
  | 'mrr desc'
  | 'source desc';

export function GrowthSortControl({
  sortBy,
  setSortBy,
  paidMembersEnabled,
}: {
  sortBy: GrowthSortOrder;
  setSortBy: (value: GrowthSortOrder) => void;
  paidMembersEnabled: boolean | undefined;
}) {
  if (!paidMembersEnabled) {
    return null;
  }
  const options = [
    { value: 'free_members desc' as const, label: 'Most free members' },
    { value: 'paid_members desc' as const, label: 'Most paid members' },
    { value: 'mrr desc' as const, label: 'Highest MRR impact' },
  ];
  return (
    <SortMenu
      options={options}
      selectTriggerClassName="lg:hidden max-lg:@max-[400px]/growth:hidden @[800px]/growth:hidden"
      sheetTriggerClassName="lg:hidden @[400px]/growth:hidden"
      title="Sort growth"
      value={sortBy}
      onValueChange={setSortBy}
    />
  );
}
