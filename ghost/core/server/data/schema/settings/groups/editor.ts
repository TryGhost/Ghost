import { z } from 'zod';
import { settingMeta } from '../meta';

export const editor = {
  editor_default_email_recipients: z
    .enum(['disabled', 'visibility', 'filter'])
    .default('visibility')
    .register(settingMeta, { editable: true }),
  editor_default_email_recipients_filter: z
    .string()
    .default('all')
    .register(settingMeta, { editable: true }),
};
