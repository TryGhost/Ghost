import { createContext, useContext } from 'react';

export const ListClockContext = createContext<Date | undefined>(undefined);

export function useListNow() {
  return useContext(ListClockContext);
}
