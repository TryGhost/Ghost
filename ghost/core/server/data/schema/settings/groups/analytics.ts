import { z } from 'zod';
import { settingMeta } from '../meta';

export const analytics = {
  outbound_link_tagging: z.boolean().default(true).register(settingMeta, { editable: true }),
  web_analytics: z.boolean().default(true).register(settingMeta, { editable: true }),
};
