import { z } from 'zod';
import { settingMeta } from '../meta';

export const transistor = {
  transistor: z.boolean().default(false).register(settingMeta, { editable: true }),
  transistor_portal_enabled: z
    .boolean()
    .default(true)
    .register(settingMeta, { flags: 'PUBLIC', editable: true }),
  transistor_portal_heading: z
    .string()
    .default('Podcasts')
    .register(settingMeta, { flags: 'PUBLIC', editable: true }),
  transistor_portal_description: z
    .string()
    .default('Access your private podcast feed')
    .register(settingMeta, { flags: 'PUBLIC', editable: true }),
  transistor_portal_button_text: z
    .string()
    .default('View')
    .register(settingMeta, { flags: 'PUBLIC', editable: true }),
  transistor_portal_url_template: z
    .string()
    .default('https://partner.transistor.fm/ghost/{memberUuid}')
    .register(settingMeta, { flags: 'PUBLIC', editable: true }),
};
