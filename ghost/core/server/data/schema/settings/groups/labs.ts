import { z } from 'zod';
import { settingMeta } from '../meta';

export const labs = {
  labs: z.record(z.string(), z.boolean()).default({}).register(settingMeta, { editable: true }),
};
