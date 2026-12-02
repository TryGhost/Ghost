import { z } from 'zod';
import { settingMeta } from '../meta';

export const recommendations = {
  recommendations_enabled: z.boolean().default(false).register(settingMeta, { editable: true }),
};
