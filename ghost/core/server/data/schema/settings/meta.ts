import { z } from 'zod';

export type SettingFlags = 'PUBLIC' | 'RO' | 'PUBLIC,RO';

export interface SettingMeta {
  /** Stored in the settings row's `flags` column */
  flags?: SettingFlags;
  /** Admin API clients may write it */
  editable?: true;
  /** validator.js `isTimezone`, which the value schema can't express yet */
  isTimezone?: true;
}

/** Per-setting metadata. Register a field with `.register(settingMeta, {...})`. */
export const settingMeta = z.registry<SettingMeta>();

/** A navigation menu item. Loose: items also carry fields such as an icon. */
export const navigationItem = z.looseObject({ label: z.string(), url: z.string() });
