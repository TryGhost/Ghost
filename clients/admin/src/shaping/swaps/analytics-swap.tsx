import { ACTIVE_EXPLORATION } from '@/shaping/view';
import { Outlet, useLocation } from '@tryghost/admin-x-framework';
import { Suspense } from 'react';

// SHAPING PROTOTYPE ONLY — never merge (see src/shaping/README.md).
//
// The one swap point under /analytics: the exploration's version of this
// screen, if it has one; otherwise the real screen.
export const AnalyticsSwap = () => {
  const { pathname } = useLocation();
  const Screen = ACTIVE_EXPLORATION.screens[pathname.replace(/\/+$/, '')];
  return Screen ? (
    <Suspense fallback={null}>
      <Screen />
    </Suspense>
  ) : (
    <Outlet />
  );
};
