import { z } from 'zod';
import { settingMeta } from '../meta';

export const indexnow = {
  indexnow_api_key: z.string().nullable().default(null).register(settingMeta, { editable: true }),
};
