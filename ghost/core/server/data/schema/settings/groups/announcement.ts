import { z } from 'zod';
import {
  ANNOUNCEMENT_BACKGROUND_VALUES,
  ANNOUNCEMENT_VISIBILITY_VALUES,
} from '../announcement.values';
import { settingMeta } from '../meta';

export const announcement = {
  announcement_content: z
    .string()
    .nullable()
    .default(null)
    .register(settingMeta, { flags: 'PUBLIC', editable: true }),
  announcement_visibility: z
    .array(z.enum(ANNOUNCEMENT_VISIBILITY_VALUES))
    .default([])
    .register(settingMeta, { editable: true }),
  announcement_background: z
    .enum(ANNOUNCEMENT_BACKGROUND_VALUES)
    .default('dark')
    .register(settingMeta, { flags: 'PUBLIC', editable: true }),
};
