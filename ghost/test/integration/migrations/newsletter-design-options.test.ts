import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import ObjectID from 'bson-objectid';

const testUtils = require('../../utils');
const db = require('../../../core/server/data/db');

const VERSIONS = path.join(__dirname, '../../../core/server/data/migrations/versions');

function loadMigration(slug: string) {
  const [file] = fs
    .readdirSync(VERSIONS)
    .flatMap((version) =>
      fs
        .readdirSync(path.join(VERSIONS, version))
        .map((name) => path.join(VERSIONS, version, name)),
    )
    .filter((candidate) => candidate.endsWith(`-${slug}.ts`));
  assert.ok(file, `finds the ${slug} migration`);
  return require(file).default;
}

type Migration = ReturnType<typeof loadMigration>;

/** The migrations that add the newsletter design options, in the order they run. */
const migrations: Migration[] = ['add-design-options-to-newsletters'].map(loadMigration);

/** Runs one step of `migration` as knex-migrator does: in a transaction when it asks for one. */
const run = (migration: Migration, step: 'up' | 'down') =>
  migration.config.transaction
    ? db.knex.transaction((transacting: unknown) => migration[step]({ transacting }))
    : migration[step]({ connection: db.knex });

async function migrate() {
  for (const migration of migrations) {
    await run(migration, 'up');
  }
}

async function rollBack() {
  for (const migration of [...migrations].reverse()) {
    await run(migration, 'down');
  }
}

const DESIGN_COLUMNS = [
  'layout',
  'card_color',
  'card_corners',
  'content_width',
  'line_spacing',
  'divider_style',
  'show_byline',
  'show_view_in_browser',
];

/** Adds a newsletter to the table as it is, leaving every other column to its default. */
const insert = (name: string) =>
  db.knex('newsletters').insert({
    id: ObjectID().toHexString(),
    uuid: crypto.randomUUID(),
    name,
    slug: name.toLowerCase().replace(/\s+/g, '-'),
    created_at: db.knex.fn.now(),
  });

const designOf = (name: string) =>
  db
    .knex('newsletters')
    .where({ name })
    .first(...DESIGN_COLUMNS);

describe('Migrations: newsletter design options', function () {
  beforeAll(testUtils.teardownDb);
  beforeAll(testUtils.setup());

  // Each test starts from the table as it was before the design options.
  beforeEach(async function () {
    await db.knex('newsletters').whereIn('name', ['Existing', 'Added later']).del();
    await rollBack();
  });

  // Leaves the table as the schema defines it for the suites that run after this one.
  afterAll(async function () {
    await db.knex('newsletters').whereIn('name', ['Existing', 'Added later']).del();
    await migrate();
  });

  it("adds the design options, with existing newsletters keeping today's look", async function () {
    await insert('Existing');

    await migrate();

    const existing = await designOf('Existing');
    assert.deepEqual(
      {
        ...existing,
        show_byline: !!existing.show_byline,
        show_view_in_browser: !!existing.show_view_in_browser,
      },
      {
        layout: 'flat',
        card_color: null,
        card_corners: 'rounded',
        content_width: 'wide',
        line_spacing: 'default',
        divider_style: 'thin',
        show_byline: true,
        show_view_in_browser: true,
      },
    );

    const everyContentWidth = await db.knex('newsletters').distinct().pluck('content_width');
    assert.deepEqual(everyContentWidth, ['wide']);
  });

  it('gives a newsletter added after the migration the same look as existing ones', async function () {
    await insert('Existing');
    await migrate();

    await insert('Added later');

    assert.deepEqual(await designOf('Added later'), await designOf('Existing'));
    assert.equal((await designOf('Added later')).content_width, 'wide');
  });

  it('leaves existing newsletters as they are when it runs again', async function () {
    await insert('Existing');
    await migrate();

    await migrate();

    assert.equal((await designOf('Existing')).content_width, 'wide');
  });

  it('removes the design options when rolled back', async function () {
    await migrate();

    await rollBack();

    const remaining = await Promise.all(
      DESIGN_COLUMNS.map((column) => db.knex.schema.hasColumn('newsletters', column)),
    );
    assert.deepEqual(
      remaining,
      DESIGN_COLUMNS.map(() => false),
    );
  });
});
