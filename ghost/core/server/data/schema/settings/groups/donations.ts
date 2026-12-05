import { z } from 'zod';
import { settingMeta } from '../meta';

export const donations = {
  donations_currency: z.string().min(1).default('USD').register(settingMeta, { editable: true }),
  donations_suggested_amount: z.number().default(500).register(settingMeta, { editable: true }),
};
