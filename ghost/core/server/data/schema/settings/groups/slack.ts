import { z } from 'zod';
import { settingMeta } from '../meta';

export const slack = {
  slack_url: z.string().default('').register(settingMeta, { editable: true }),
  slack_username: z.string().default('Ghost').register(settingMeta, { editable: true }),
};
