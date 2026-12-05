import { z } from 'zod';
import { settingMeta } from '../meta';

export const unsplash = {
  unsplash: z.boolean().default(true).register(settingMeta, { editable: true }),
};
