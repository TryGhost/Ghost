import { useLocation, useNavigate } from '@tryghost/admin-x-framework';
import { z } from 'zod';

const AppReturnState = z.object({ fromApp: z.literal(true) });

/** Only a navigation initiated by an app has a caller to return to. */
export function useAppReturn() {
  const navigate = useNavigate();
  const fromApp = AppReturnState.safeParse(useLocation().state).success;
  const close = () => (fromApp ? navigate(-1) : navigate('/apps', { replace: true }));
  return { fromApp, close };
}
