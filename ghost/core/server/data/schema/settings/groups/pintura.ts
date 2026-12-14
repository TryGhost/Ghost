import { z } from 'zod';
import { settingMeta } from '../meta';

export const pintura = {
  pintura: z.boolean().default(true).register(settingMeta, { editable: true }),
  pintura_js_url: z.string().nullable().default(null).register(settingMeta, { editable: true }),
  pintura_css_url: z.string().nullable().default(null).register(settingMeta, { editable: true }),
};
