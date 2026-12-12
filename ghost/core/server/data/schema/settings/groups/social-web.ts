import { z } from 'zod';
import { settingMeta } from '../meta';

export const socialWeb = {
  social_web: z.boolean().default(true).register(settingMeta, { editable: true }),
};
