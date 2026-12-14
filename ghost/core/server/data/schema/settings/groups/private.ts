import { z } from 'zod';
import { settingMeta } from '../meta';

export const privateSite = {
  is_private: z.boolean().default(false).register(settingMeta, { editable: true }),
  password: z.string().default('').register(settingMeta, { editable: true }),
  public_hash: z.string().nullable().default(null),
};
