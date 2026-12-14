import { z } from 'zod';
import { settingMeta } from '../meta';

export const theme = {
  active_theme: z.string().default('source').register(settingMeta, { flags: 'RO' }),
};
