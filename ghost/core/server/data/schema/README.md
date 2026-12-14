# Schema and default data

This directory defines the database shape and the records a new Ghost database
starts with.

## Sources of truth

- `schema.ts` is the final table and index structure expected after every
  migration has run.
- `fixtures/fixtures.json` contains durable records and relationships required
  by a new site, including roles, the owner, starter content, tiers, and a
  newsletter. Permissions are defined in
  `core/server/auth/permissions/permissions-data.ts`; the permissions
  tables in `schema.ts` are unused until they are dropped.
- `settings/` defines every setting as a Zod field, one file per settings
  group, and the defaults a site starts with.

The initialization migrations create the tables and then use the fixture
manager to add missing fixture records. The settings model flattens the grouped
default settings and inserts settings missing from the database. Some
values, such as signing keys and secrets, are generated when the defaults are
populated rather than written in the group files.

Fixtures and default settings are different mechanisms. Fixtures create model
records and relationships; default settings describe rows in the `settings`
table.

## Fixtures

Fixture entries are added through their Bookshelf models. The fixture manager
checks for an existing record before inserting it, adds roles and the owner
before dependent records, and then creates the declared relationships.

Use fixtures only for records every new Ghost installation requires. Sample
development data belongs in the data generator, not in `fixtures.json`.

When changing fixtures:

1. Update `fixtures/fixtures.json`.
2. Add a database migration when existing installations need the same change.
3. Update affected models, exporter lists, and tests.
4. Run the database integrity test documented in the
   [database migrations guide](../../../../../docs/practices/database-migrations.md).

## Settings

Each file in `settings/groups/` describes one settings group as Zod fields:
the field is the setting's parsed value, `.default()` is its default, and
`.register(settingMeta, {...})` adds its `flags`, whether Admin API clients may
write it (`editable`), and any rule the field can't express yet.

```ts
title: z.string().max(150).default('Ghost').register(settingMeta, {flags: 'PUBLIC', editable: true}),
```

`settings/index.ts` composes the groups, in the order a fresh install inserts
them, and derives what the rest of Ghost reads from the fields:

- the stored default: booleans as `'true'`/`'false'`, arrays and objects as JSON;
- the `type` column: `string` (strings and enums), `number`, `boolean`,
  `array` or `object`;
- the validator.js rules the settings model runs: `.max()` becomes `isLength`,
  `.min(1)` becomes `isEmpty: false`, an enum becomes `isIn`, and a non-null
  boolean must be `'true'` or `'false'`;
- the keys the Admin API may write.

Signing keys, secrets and similar values default to `null`; the settings model
generates them when it populates the defaults.

The flags used by settings migrations are:

- `PUBLIC`: identifies a setting intended for a public settings surface.
- `RO`: identifies a read-only setting.
- `PUBLIC,RO`: applies both flags.

Flags are part of the setting's stored contract, but each API surface still
controls which settings it selects and how they may be changed. Check the
relevant endpoint and serializer rather than assuming the flag alone grants
access.

The `core` group is restricted to internal access. Other groups organize
settings that are commonly read or edited together; they do not by themselves
make a setting public.

The test database starts from these defaults with the changes in
`test/utils/test-default-settings.ts`.

When adding or changing a default setting:

1. Add or change the field in its `settings/groups/` file for new
   installations. Register `editable: true` if Admin API clients may write it.
2. Add a migration for existing installations. Use the settings migration
   utilities rather than inserting a row by hand.
3. Update validation, API serializers, and tests when the setting's behaviour
   requires it.
4. Run the database integrity test.

Do not put environment-specific configuration in default settings. Runtime
configuration belongs in Ghost's configuration system; see the
[configuration guide](../../../../../docs/codebase/configuration.md).

## Schema changes

Changing `schema.ts` alone does not update an existing database. Every schema
change needs a migration that moves an installed database to the new shape.
Follow the [database migrations guide](../../../../../docs/practices/database-migrations.md)
for generation, iteration, testing, and review requirements.

Tables listed in `in-development.ts` are the exception: they are created only
in development and testing databases and need no migration until their
definition is final. See the guide's section on new tables still in
development.
