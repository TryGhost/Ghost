import { z } from 'zod';
import { settingMeta } from '../meta';

export const views = {
  shared_views: z.array(z.unknown()).default([]).register(settingMeta, { editable: true }),
};
