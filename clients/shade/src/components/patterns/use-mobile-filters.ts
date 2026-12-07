import { useSyncExternalStore } from 'react';

const query = '(width < 1024px)';
const subscribe = (onChange: () => void) => {
  const media = window.matchMedia(query);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
};
const getSnapshot = () => window.matchMedia(query).matches;

const getServerSnapshot = () => false;

export function useMobileFilters() {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
