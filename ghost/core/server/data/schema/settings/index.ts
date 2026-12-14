import errors from '@tryghost/errors';
import { z } from 'zod';
import { analytics } from './groups/analytics';
import { announcement } from './groups/announcement';
import { comments } from './groups/comments';
import { core } from './groups/core';
import { donations } from './groups/donations';
import { editor } from './groups/editor';
import { email } from './groups/email';
import { explore } from './groups/explore';
import { firstpromoter } from './groups/firstpromoter';
import { indexnow } from './groups/indexnow';
import { labs } from './groups/labs';
import { members } from './groups/members';
import { pintura } from './groups/pintura';
import { portal } from './groups/portal';
import { privateSite } from './groups/private';
import { recommendations } from './groups/recommendations';
import { security } from './groups/security';
import { site } from './groups/site';
import { slack } from './groups/slack';
import { socialWeb } from './groups/social-web';
import { theme } from './groups/theme';
import { transistor } from './groups/transistor';
import { unsplash } from './groups/unsplash';
import { views } from './groups/views';
import { settingMeta, type SettingFlags } from './meta';

/**
 * Every setting, keyed by group, in the order a fresh install inserts them.
 *
 * Adding a setting: add a field to its group file, add a migration for
 * existing sites, and update the hash in the schema integrity test.
 */
export const settingGroups = {
  core,
  site,
  theme,
  private: privateSite,
  members,
  portal,
  email,
  firstpromoter,
  labs,
  slack,
  unsplash,
  transistor,
  views,
  editor,
  announcement,
  comments,
  analytics,
  pintura,
  donations,
  recommendations,
  security,
  social_web: socialWeb,
  explore,
  indexnow,
} satisfies Record<string, z.ZodRawShape>;

/** Every setting's parsed value, keyed by setting */
export const settingsSchema = z.object({
  ...core,
  ...site,
  ...theme,
  ...privateSite,
  ...members,
  ...portal,
  ...email,
  ...firstpromoter,
  ...labs,
  ...slack,
  ...unsplash,
  ...transistor,
  ...views,
  ...editor,
  ...announcement,
  ...comments,
  ...analytics,
  ...pintura,
  ...donations,
  ...recommendations,
  ...security,
  ...socialWeb,
  ...explore,
  ...indexnow,
});

export type SettingValues = z.output<typeof settingsSchema>;
export type SettingKey = keyof SettingValues & string;

export type SettingType = 'string' | 'number' | 'boolean' | 'array' | 'object';

/** validator.js rules the settings model runs against the stored value */
export interface SettingValidations {
  isTimezone?: true;
  isEmpty?: false;
  isIn?: [string[]];
  isLength?: { max: number };
}

/** A setting as the settings model reads it: stored default, type, flags and rules */
export interface DefaultSetting {
  defaultValue: string | number | null;
  type: SettingType;
  flags?: SettingFlags;
  validations?: SettingValidations;
}

/** Settings Admin API clients may write */
export const editableSettingKeys = (Object.keys(settingsSchema.shape) as SettingKey[]).filter(
  (key) => settingMeta.get(settingsSchema.shape[key])?.editable,
);

function describeSetting(key: string, field: z.ZodType): DefaultSetting {
  if (!(field instanceof z.ZodDefault)) {
    throw new errors.IncorrectUsageError({ message: `Setting ${key} needs a default` });
  }

  const value: unknown = field.parse(undefined);
  let inner: z.core.$ZodType = field.unwrap();
  const nullable = inner instanceof z.ZodNullable;
  if (inner instanceof z.ZodNullable) {
    inner = inner.unwrap();
  }

  const meta = settingMeta.get(field);
  const validations: SettingValidations = {};
  let type: SettingType;

  if (inner instanceof z.ZodBoolean) {
    type = 'boolean';
    if (!nullable) {
      validations.isIn = [['true', 'false']];
    }
  } else if (inner instanceof z.ZodNumber) {
    type = 'number';
    if (!nullable) {
      validations.isEmpty = false;
    }
  } else if (inner instanceof z.ZodArray) {
    type = 'array';
  } else if (inner instanceof z.ZodRecord || inner instanceof z.ZodObject) {
    type = 'object';
  } else if (inner instanceof z.ZodEnum) {
    type = 'string';
    validations.isEmpty = false;
    validations.isIn = [inner.options.map(String)];
  } else if (inner instanceof z.ZodString) {
    type = 'string';
    if (meta?.isTimezone) {
      validations.isTimezone = true;
    }
    if (inner.minLength) {
      validations.isEmpty = false;
    }
    if (inner.maxLength !== null) {
      validations.isLength = { max: inner.maxLength };
    }
  } else {
    throw new errors.IncorrectUsageError({
      message: `Setting ${key} has a type the settings table can't store`,
    });
  }

  let defaultValue: DefaultSetting['defaultValue'];
  if (value === null || typeof value === 'string' || typeof value === 'number') {
    defaultValue = value;
  } else if (typeof value === 'boolean') {
    defaultValue = String(value);
  } else {
    defaultValue = JSON.stringify(value);
  }

  return {
    defaultValue,
    type,
    ...(meta?.flags && { flags: meta.flags }),
    ...(Object.keys(validations).length && { validations }),
  };
}

/** The grouped defaults the settings model reads. Fresh objects each call: the model adds fields to them. */
export function buildDefaultSettings(): Record<string, Record<string, DefaultSetting>> {
  return Object.fromEntries(
    Object.entries(settingGroups).map(([group, shape]) => [
      group,
      Object.fromEntries(
        Object.entries(shape).map(([key, field]) => [key, describeSetting(key, field)]),
      ),
    ]),
  );
}
