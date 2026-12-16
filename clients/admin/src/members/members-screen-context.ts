import { type MutableRefObject, createContext, useContext } from 'react';
import type { Filter } from '@tryghost/shade/patterns';
import type { Member, useBrowseMembersInfinite } from '@tryghost/admin-x-framework/api/members';
import type { MembersPageSettings } from './hooks/use-members-page-settings';

interface MembersScreenFilters {
  filters: Filter[];
  nql: string | undefined;
  listFilter: string | undefined;
  search: string;
  hasFilterOrSearch: boolean;
  setFilters: (filters: Filter[], options?: { replace?: boolean }) => void;
  clearAll: (options?: { replace?: boolean }) => void;
}

interface MembersScreenList {
  query: ReturnType<typeof useBrowseMembersInfinite>;
  members: Member[] | undefined;
  total: number;
  isLoading: boolean;
  isError: boolean;
  refetch: () => void;
}

interface MembersScreenSearch {
  input: string;
  onChange: (value: string) => void;
  reset: () => void;
  isMobileOpen: boolean;
  isMobileOpenedByUser: boolean;
  toggleMobile: () => void;
}

export interface MembersScreenState {
  settings: MembersPageSettings;
  headerRef: MutableRefObject<HTMLDivElement | null>;
  filters: MembersScreenFilters;
  list: MembersScreenList;
  search: MembersScreenSearch;
  multipleActiveSubscriptions: { count: number; hasResolvedCount: boolean };
  filterBarContainer: HTMLDivElement | null;
  setFilterBarContainer: (element: HTMLDivElement | null) => void;
}

export const MembersScreenContext = createContext<MembersScreenState | null>(null);

export function useMembersScreen(): MembersScreenState {
  const state = useContext(MembersScreenContext);
  if (!state) {
    throw new Error('useMembersScreen must be used inside MembersScreen');
  }
  return state;
}
