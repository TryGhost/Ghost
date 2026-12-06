import assert from 'node:assert/strict';
import { z } from 'zod';
import {
  buildDefaultSettings,
  editableSettingKeys,
  settingGroups,
  settingsSchema,
} from '../../../../../core/server/data/schema/settings';

describe('Settings schema', function () {
  it('every default matches its own field', function () {
    for (const [key, field] of Object.entries(settingsSchema.shape)) {
      assert.ok(field instanceof z.ZodDefault, `${key} needs a default`);
      const result = field.unwrap().safeParse(field.parse(undefined));
      assert.ok(result.success, `${key}: ${result.error?.message}`);
    }
  });

  it('no setting is in two groups', function () {
    const count = Object.values(settingGroups).reduce(
      (total, group) => total + Object.keys(group).length,
      0,
    );
    assert.equal(Object.keys(settingsSchema.shape).length, count);
  });

  it('core settings are never editable', function () {
    const editableCore = Object.keys(settingGroups.core).filter((key) =>
      (editableSettingKeys as string[]).includes(key),
    );
    assert.deepEqual(editableCore, []);
  });

  it('derives what the settings model stores from each field', function () {
    const { site, private: privateSite, members, core } = buildDefaultSettings();

    assert.deepEqual(site.title, {
      defaultValue: 'Ghost',
      type: 'string',
      flags: 'PUBLIC',
      validations: { isLength: { max: 150 } },
    });
    assert.deepEqual(site.timezone, {
      defaultValue: 'Etc/UTC',
      type: 'string',
      validations: { isTimezone: true, isEmpty: false },
    });
    assert.deepEqual(site.navigation, {
      defaultValue: '[{"label":"Home","url":"/"},{"label":"About","url":"/about/"}]',
      type: 'array',
    });
    assert.deepEqual(privateSite.is_private, {
      defaultValue: 'false',
      type: 'boolean',
      validations: { isIn: [['true', 'false']] },
    });
    assert.deepEqual(members.members_signup_access, {
      defaultValue: 'all',
      type: 'string',
      validations: { isEmpty: false, isIn: [['all', 'paid', 'invite', 'none']] },
    });
    assert.deepEqual(members.stripe_connect_livemode, { defaultValue: null, type: 'boolean' });
    assert.deepEqual(core.next_update_check, { defaultValue: null, type: 'number' });
  });
});
