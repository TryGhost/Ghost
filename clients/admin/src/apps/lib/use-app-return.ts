import { useLocation, useNavigate } from '@tryghost/admin-x-framework';

/** Only a navigation initiated by an app has a caller to return to. */
export function useAppReturn() {
  const navigate = useNavigate();
  const state = useLocation().state as { fromApp?: boolean } | null;
  const fromApp = state?.fromApp === true;
  const close = () => (fromApp ? navigate(-1) : navigate('/apps', { replace: true }));
  return { fromApp, close };
}
