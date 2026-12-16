import { type Filter, FilterBar, Filters, useMobileFilters } from '@tryghost/shade/patterns';
import type { ReactNode } from 'react';
import { usePostFilterFields } from '@/posts/list/use-post-filter-fields';
import type { PostResource } from '@/posts/list/post-resource';
import type { User } from '@tryghost/admin-x-framework/api/users';

interface PostsFiltersProps {
  barContainer: HTMLElement | null;
  resource: PostResource;
  filters: Filter<string>[];
  params?: Parameters<typeof usePostFilterFields>[2];
  currentUser?: User;
  /**
   * Save/Edit view, pinned to the right of the bar beside Clear. Passed in
   * rather than rendered here, because whether it belongs in the bar at all
   * depends on state this component does not have.
   */
  viewActions?: ReactNode;
  onFiltersChange: (filters: Filter<string>[]) => void;
}

/**
 * The filter chips, using the same Shade `Filters` pattern as the Members list.
 *
 * `allowMultiple` is off: each field maps to one URL param, so a second chip on
 * the same field would be unrepresentable. Type takes several values within
 * its one chip instead.
 */
export function PostsFilters({
  resource,
  barContainer,
  filters,
  params,
  currentUser,
  viewActions,
  onFiltersChange,
}: PostsFiltersProps) {
  const fields = usePostFilterFields(resource, currentUser, params);
  const mobile = useMobileFilters();
  const hasFilters = filters.length > 0;

  // Pinned right: inline it would read as another chip's own X, and wrapping
  // chips would drag it down off the first row.
  const trailingActions = hasFilters ? (
    <FilterBar.Actions>
      <FilterBar.Action
        className="hidden items-center lg:inline-flex"
        type="button"
        variant="ghost"
        onClick={() => onFiltersChange([])}
      >
        Clear
      </FilterBar.Action>
      {viewActions}
    </FilterBar.Actions>
  ) : undefined;

  return (
    <Filters
      addButton={<Filters.Trigger />}
      allowMultiple={false}
      barContainer={barContainer}
      // Reserve space for the pinned actions beside the chips.
      className={hasFilters && !mobile ? 'sm:!pr-40 [&>button]:order-last' : undefined}
      clearButton={trailingActions}
      fields={fields}
      filters={filters}
      inlineActions={viewActions}
      keyboardShortcut="f"
      popoverAlign="start"
      showClearButton={hasFilters}
      // Hides only the four-item *field* list's search; the tag and
      // author value pickers keep their own.
      showSearchInput={false}
      onChange={onFiltersChange}
    />
  );
}
