import { z } from 'zod';
import { settingMeta } from '../meta';

export const comments = {
  comments_enabled: z
    .enum(['off', 'all', 'paid'])
    .default('all')
    .register(settingMeta, { editable: true }),
};
