---
name: Create database migration
description: Create a database migration to add a table, add columns to an existing table, add a setting, or otherwise change the schema of Ghost's MySQL database. Use this skill whenever the task involves modifying Ghost's database schema — including adding, removing, or renaming columns or tables, adding new settings, creating indexes, updating data, or any change that requires a migration file in ghost. Also use when the user references schema.ts, knex-migrator, the migrations directory, or asks to "add a field" or "add a column" to any Ghost model/table. Even if the user frames it as a feature or Linear issue, if the implementation requires a schema change, this skill applies.
---

# Create Database Migration

Read the canonical human guidance in
[`docs/practices/database-migrations.md`](../../../docs/practices/database-migrations.md)
before making a migration. This skill is the executable checklist that
accompanies it.

## Instructions

If you are adding a new table whose shape is still changing, consider marking it
as in development instead of writing a migration yet; see "New tables still in
development" in the guide.

1. Create a new, empty migration file: `pnpm gx generate migration <kebab-case-slug>` from the repository root. Create the file with this command rather than by hand: it names the file and places it in the folder for unreleased migrations. The slug must be kebab-case (e.g. `add-column-to-posts`).
2. The above command will create the empty TypeScript migration file with the appropriate name in `ghost/core/server/data/migrations/versions/next`, the folder for migrations that are not released yet. The next release moves it into a numbered version folder; do not move it by hand or change the package versions.
3. Update the migration file with the changes you want to make in the database, following the existing patterns in the codebase. Where appropriate, prefer to use the utility functions in `ghost/core/server/data/migrations/utils/*`. Write new migrations in TypeScript. All existing migrations, including `init/`, are TypeScript too.
4. Update the schema definition file in `ghost/core/server/data/schema/schema.ts`, and make sure it aligns with the latest changes from the migration.
5. Test the migration manually from the repository root: `pnpm knex-migrator migrate`
6. Roll the migration back to test `down()`: `pnpm knex-migrator rollback --v {current version} --force`, where the current version is the major and minor in `ghost/package.json` (e.g. `6.82` for `6.82.1-rc.0`), then migrate forward again. For a release candidate whose patch is `0` (e.g. `6.83.0-rc.0`), use the last released minor instead (`6.82`); see "Iterating" in the guide.
7. Run the migration integration test, which covers initialization, rollback, forward migration, and idempotency: `cd ghost && pnpm test:single test/integration/migrations/migration.test.js`. It needs MySQL running, which `pnpm dev` starts.
8. If adding or dropping a table, update `ghost/core/server/data/exporter/table-lists.js` as appropriate. The consistency assertion in `ghost/test/unit/server/data/exporter/index.test.js` checks that every schema table is classified in the exporter lists.
9. Run the focused exporter unit test when the table lists change: `cd ghost && pnpm test:single test/unit/server/data/exporter/index.test.js`.
10. For schema changes, run the schema-sync test: `cd ghost && pnpm test:single test/integration/migrations/schema-sync.test.ts`. For changes to fixtures, default settings, or default routes, run the database integrity test and update only the affected hash: `cd ghost && pnpm test:single test/unit/server/data/schema/integrity.test.ts`
11. Run unit tests in Ghost core, and iterate until they pass: `cd ghost && pnpm test:unit`

## Examples

See [examples.md](examples.md) for example migrations.

## Rules

See [rules.md](rules.md) for rules that should always be followed when creating database migrations.
