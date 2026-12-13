#!/usr/bin/env node

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';

const MIGRATION_TEMPLATE = `import logging from '@tryghost/logging';

// For DDL - schema changes
// import { createNonTransactionalMigration } from '../../utils';

// For DML - data changes
// import { createTransactionalMigration } from '../../utils';

// Or use a specific helper
// import { addTable, createAddColumnMigration } from '../../utils';

export default /**/;
`;

const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function isValidSlug(slug: unknown): slug is string {
  return typeof slug === 'string' && SLUG_PATTERN.test(slug);
}

// Holds the unreleased migrations until a release moves them into a numbered version folder.
const NEXT_FOLDER = 'next';

type MigrationOptions = {
  slug: string;
  coreDir: string;
  date?: Date;
};

/**
 * Creates an empty migration file in `versions/next`, the folder for unreleased
 * migrations. The package version stays as it is: knex-migrator runs
 * `versions/next` at any version, and the release picks a minor bump when it
 * finds new migrations.
 */
function createMigration({ slug, coreDir, date }: MigrationOptions) {
  if (!isValidSlug(slug)) {
    throw new Error(`Invalid slug: "${slug}". Use kebab-case (e.g. add-column-to-posts)`);
  }

  const migrationsDir = path.join(coreDir, 'core', 'server', 'data', 'migrations', 'versions');
  const versionDir = path.join(migrationsDir, NEXT_FOLDER);

  const timestamp = (date || new Date())
    .toISOString()
    .slice(0, 19)
    .replace('T', '-')
    .replaceAll(':', '-');
  const filename = `${timestamp}-${slug}.ts`;
  const migrationPath = path.join(versionDir, filename);

  fs.mkdirSync(versionDir, { recursive: true });
  try {
    fs.writeFileSync(migrationPath, MIGRATION_TEMPLATE, { flag: 'wx' });
  } catch (err) {
    if (err instanceof Error && 'code' in err && err.code === 'EEXIST') {
      throw new Error(`Migration already exists: ${migrationPath}`);
    }
    throw err;
  }

  return { migrationPath };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const slug = process.argv[2];

  if (!slug) {
    console.error('Usage: pnpm gx generate migration <slug>');
    console.error('  slug: kebab-case migration name (e.g. add-column-to-posts)');
    process.exit(1);
  }

  try {
    const coreDir = fileURLToPath(new URL('../../ghost', import.meta.url));
    const { migrationPath } = createMigration({ slug, coreDir });

    console.log(`Created migration: ${migrationPath}`);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}

export { isValidSlug, createMigration };
