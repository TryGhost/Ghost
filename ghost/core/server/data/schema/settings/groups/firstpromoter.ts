import { z } from 'zod';
import { settingMeta } from '../meta';

export const firstpromoter = {
  firstpromoter: z.boolean().default(false).register(settingMeta, { editable: true }),
  firstpromoter_id: z.string().nullable().default(null).register(settingMeta, { editable: true }),
};
