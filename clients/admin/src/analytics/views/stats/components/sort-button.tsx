import React from 'react';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import { LucideIcon } from '@tryghost/shade/utils';
import { TableHeadButton } from '@tryghost/shade/components';

interface SortButtonProps<T extends string> {
  sortBy: T;
  setSortBy: (sort: T) => void;
  activeSortBy: T;
  children: React.ReactNode;
}

const SortButton = <T extends string>({
  sortBy,
  setSortBy,
  activeSortBy,
  children,
}: SortButtonProps<T>) => {
  // The small button size forces a font size over the Admin 7 column label.
  const admin7Design = useFeatureFlag('admin7Design');
  return (
    <TableHeadButton
      className={sortBy === activeSortBy ? 'text-foreground' : undefined}
      size={admin7Design ? 'default' : 'sm'}
      onClick={() => {
        setSortBy(sortBy);
      }}
    >
      {children}
      {sortBy === activeSortBy && <LucideIcon.ArrowUpDown />}
    </TableHeadButton>
  );
};

export default SortButton;
