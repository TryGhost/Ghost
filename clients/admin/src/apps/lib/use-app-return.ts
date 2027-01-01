import { useLocation, useNavigate } from '@tryghost/admin-x-framework';
import { AppManifestSchema } from '@tryghost/app-contracts/manifest';
import { z } from 'zod';

const AppReturnState = z.object({
  fromApp: z.literal(true),
  linkedAppId: AppManifestSchema.shape.id.optional(),
});

/** Only a navigation initiated by an app has a caller to return to. */
export function useAppReturn() {
  const navigate = useNavigate();
  const source = AppReturnState.safeParse(useLocation().state);
  const fromApp = source.success;
  const close = () => (fromApp ? navigate(-1) : navigate('/apps', { replace: true }));
  return { fromApp, linkedAppId: source.data?.linkedAppId, close };
}
