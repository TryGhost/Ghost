# Database Migrations

## Why might I need a migration?

Database migrations transform the state of Ghost's database when Ghost boots.
For example, a migration may:

- Add a table.
- Add a column to a table.
- Manipulate existing data.

> Migrations are dangerous and need to be treated with a great deal of care.
> This is one of the places where a mistake can cause widespread damage.

## How to write a migration

### Planning

Migrations should be carefully planned and written as one of the first steps in
feature development. This allows more time for feedback during review. They
should not be rushed.

Before writing the migration, be clear about the expected schema, including the
tables and columns that are needed and the naming they will use. For data
migrations, understand the size and shape of the existing data first.

### Creating the migration file

Create a migration file from the repository root:

```bash
pnpm gx generate migration <slug>
```

The slug must be kebab-case, for example `add-column-to-posts`. The script:

- Places the file in `core/server/data/migrations/versions/next/`, the folder
  for migrations that are not released yet.
- Leaves the package versions as they are. `knex-migrator` runs `versions/next`
  at any version.

The next release moves the migrations in `versions/next` into a numbered version
folder, and is a minor release because of them. Do not move them by hand, and
do not create a numbered folder.

Always use this command rather than creating or naming the file manually. CI
checks the placement of new migrations with
[`tools/scripts/ci/check-migration-integrity.ts`](../../tools/scripts/ci/check-migration-integrity.ts).

### Writing the migration

1. Open the generated TypeScript migration file in
   `core/server/data/migrations/versions/next/`.
2. Add the database changes, using similar existing migrations as examples.
   Older migrations are JavaScript; leave them unchanged and write new ones in
   TypeScript so the migration helpers' types check them.
3. Run the migration with `pnpm knex-migrator migrate` from the repository
   root while following the iteration guidance below.
4. For schema changes, update `core/server/data/schema/schema.ts` to match.

#### Types of migration

Migration pull requests generally contain one of two types of change:

- **DDL (data definition language)** migrations change the database schema.
  They require a migration for existing databases and a matching update to
  `schema.ts`. New tables must also be added to the export list.
- **DML (data manipulation language)** migrations change data already stored in
  the tables. They generally require only the migration itself and focused
  tests.

### Iterating

During development, run migrations with Ghost's custom
[`knex-migrator`](https://github.com/TryGhost/knex-migrator):

```bash
pnpm knex-migrator migrate
pnpm knex-migrator rollback --v <current-version> --force
```

`<current-version>` is the major and minor of the version in
`ghost/package.json`, such as `6.82` for `6.82.1-rc.0`. Rolling back to it
undoes the migrations in `versions/next`, which are recorded under the minor
after it.

A release candidate whose patch is `0`, such as `6.83.0-rc.0`, is the exception:
the migrations are recorded under its own minor, `6.83`. Roll back to the last
released minor instead, here `6.82`.

Run these from the repository root. They run against the checkout's dev
database (`ghost_dev`, or `dev_<worktree>` in a worktree), the same one
`pnpm dev` uses.

`migrate` calls the migration's `up()` method and `rollback` calls its `down()`
method. You can use this workflow to iterate while `down()` restores the same
state that existed before `up()`.

### New tables still in development

A new table's shape often changes several times before its feature is ready.
Rather than writing a migration for each change, list the table in
`IN_DEVELOPMENT_TABLES` in
[`core/server/data/schema/in-development.ts`](../../ghost/core/server/data/schema/in-development.ts)
and define its schema in `schema.ts` without adding a versioned migration. It
is only created in development and testing databases.

To apply a changed definition to your local database, rebuild the listed
tables. This drops them and discards their data:

```bash
pnpm gx db rebuild-development-tables
```

Code that reads or writes the table must stay dormant wherever the table is not
created, for example behind a [feature flag](feature-flags.md).
The table still needs a classification in the exporter table lists.

When the definition is final, remove the table from `IN_DEVELOPMENT_TABLES`,
add the versioned migration that creates it.
Create the table with
`addTable(name, tableSpec, {replaceDevelopmentCopy: true})`: development and
testing databases already have a copy built from an earlier definition, and the
option replaces it with the final one. This discards its data and drops the
tables that reference it; Ghost recreates the ones still in development when it
next boots. From then on the table follows the normal migration rules.

### Testing

The database-backed migration suites run against MySQL, Ghost's supported
production database. Changes to retained SQLite compatibility paths should add
focused unit coverage for that dialect.

Run the schema-sync test after changing `schema.ts` or schema migrations. It
compares the migrated MySQL database structure with `schema.ts`:

```bash
cd ghost
pnpm test:single test/integration/migrations/schema-sync.test.ts
```

Run the database integrity test after changing fixtures, default settings, or
default routes. Update only the expected hash for the change you made:

```bash
cd ghost
pnpm test:single test/unit/server/data/schema/integrity.test.ts
```

Run the migration integration test to exercise initialization, rollback,
forward migration, and idempotency:

```bash
cd ghost
pnpm test:single test/integration/migrations/migration.test.js
```

Add focused tests for any non-trivial transformation, then run the affected Core
tests. CI runs the database-backed Core suites against MySQL.

### Reviewing

Review migrations for three primary concerns:

- **Correctness:** does the migration make the intended change?
- **Performance:** does it complete in a safe amount of time?
- **Safety:** does it protect against missing or invalid data?

Migration pull requests should contain as few changes as possible: only the
migration and the updates required for Ghost and its tests to continue working.
A workflow adds a [migration review checklist](../../.github/workflows/migration-review.yml)
to pull requests containing migrations.

All migrations require review. Compare the implementation with the intended
schema or feature design, and give changes to large or frequently updated tables
additional performance scrutiny.

The best place to start is an existing migration that performs a similar change.
Examples include:

- [Adding a table](https://github.com/TryGhost/Ghost/pull/16150/files)
- [Adding and populating columns](https://github.com/TryGhost/Ghost/pull/15855/files)
- [Adding a setting](https://github.com/TryGhost/Ghost/pull/15705/files)
- [Manipulating data](https://github.com/TryGhost/Ghost/pull/15952/files)

## Rules

### Performance

Schema changes, index changes, and data updates can be expensive on large
tables. Consider how the migration behaves with a large dataset and remember
that migrations block Ghost from booting until they finish.

Avoid unbounded loops and mass updates. Batch large data changes, and do not mix
DDL and DML operations in the same migration. Performance measured against a
small local database is not evidence that a migration is safe for large sites;
flag uncertain changes explicitly for reviewer attention.

A raw `ALTER TABLE` may name `ALGORITHM=INPLACE`, but must leave out the `LOCK`
clause. MySQL then takes the weakest lock the operation allows, so adding or
dropping an index still lets writes continue. Percona XtraDB Cluster and other
Galera-based servers reject `LOCK=NONE` on every in-place change, and
`LOCK=SHARED` blocks writes on standard MySQL for the whole change.

### Idempotency

It must be safe to run a migration twice. A migration may stop partway through
because of an external failure, and rerunning it must not leave the database in
an invalid state.

### Be minimal

Keep migration pull requests small. Mistakes are easier to miss when the
migration is buried in a large change.

### Be defensive

Protect against missing or unexpected data. If a migration crashes, Ghost
cannot boot.

### Log every code path

Log what every code path and early return did so a migration can be diagnosed
after it runs.

### Do not use the model layer

Migrations run against the database state from an older Ghost version, but the
model layer comes from the version being installed. A later model change can
therefore break an older migration. Use the migration's database transaction
and migration utilities directly instead.

### Use migration utilities

Use the helpers in
[`core/server/data/migrations/utils/`](../../ghost/core/server/data/migrations/utils/)
wherever possible. They contain tested implementations of common operations,
including idempotency and logging protections.

Choose the wrapper that matches the operation. DML normally uses
`createTransactionalMigration`; many DDL operations require
`createNonTransactionalMigration` or a focused schema helper such as
`addTable` or `createAddColumnMigration`. Copy a recent comparable migration
rather than assuming every operation has the same transaction behavior.

### Migrations are immutable

Once a migration is in `main`, it is final except for very limited bug or
performance fixes. Create another migration when a later change is needed.
Changing or removing a migration after it has run leaves different environments
in different database states and can break migration tracking.

For example, if a column needs to be renamed after its migration reaches `main`,
make the original migration a no-op only when necessary for a fix, then add new
migrations that create the correct column and remove the old one if it exists.

### Versioning

Migrations must preserve Ghost's version update policy: users must be able to
update from the last patch release in any supported major version.
