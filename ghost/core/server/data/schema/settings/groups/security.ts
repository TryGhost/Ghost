import { z } from 'zod';
import { settingMeta } from '../meta';

export const security = {
  require_email_mfa: z.boolean().default(false).register(settingMeta, { editable: true }),
};
