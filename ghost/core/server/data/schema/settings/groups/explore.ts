import { z } from 'zod';
import { settingMeta } from '../meta';

export const explore = {
  explore_ping: z.boolean().default(true).register(settingMeta, { editable: true }),
  explore_ping_growth: z.boolean().default(false).register(settingMeta, { editable: true }),
};
