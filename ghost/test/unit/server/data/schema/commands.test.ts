import assert from 'node:assert/strict';
import { utils as errorUtils } from '@tryghost/errors';
import createKnex, { type Knex } from 'knex';
import * as commands from '../../../../../core/server/data/schema/commands';
import type { TableDefinition } from '../../../../../core/server/data/schema/types';

// Hand-built stand-ins for the knex calls a command makes.
const asKnex = (fake: object) => fake as unknown as Knex;

describe('schema commands', function () {
  describe('getTables', function () {
    it('excludes the SQLite sequence table', async function () {
      const fakeKnex = {
        client: { config: { client: 'better-sqlite3' } },
        raw: async () => [
          { tbl_name: 'posts' },
          { tbl_name: 'sqlite_sequence' },
          { tbl_name: 'users' },
        ],
      };

      assert.deepEqual(await commands.getTables(asKnex(fakeKnex)), ['posts', 'users']);
    });
  });

  it('_hasForeignSQLite throws when knex is nox configured to use sqlite3', async function () {
    const knex = createKnex({
      client: 'mysql',
    });

    try {
      await commands._hasForeignSQLite({ transaction: knex } as Parameters<
        typeof commands._hasForeignSQLite
      >[0]);
      assert.fail('addForeign did not throw');
    } catch (err) {
      assert(err instanceof Error);
      assert.equal(errorUtils.isGhostError(err), true);
      assert.equal(err.message, 'Must use hasForeignSQLite3 on an SQLite3 database');
    }
  });

  it('_hasPrimaryKeySQLite throws when knex is configured to use sqlite', async function () {
    const knex = createKnex({
      client: 'mysql',
    });

    try {
      await commands._hasPrimaryKeySQLite(null as unknown as string, knex);
      assert.fail('hasPrimaryKeySQLite did not throw');
    } catch (err) {
      assert(err instanceof Error);
      assert.equal(errorUtils.isGhostError(err), true);
      assert.equal(err.message, 'Must use hasPrimaryKeySQLite on an SQLite3 database');
    }
  });

  describe('addTableColumn', function () {
    // addTableColumn isn't exported, so we exercise it through createTable
    // and stringify the builder rather than running it against a database.
    function ddlFor(
      client: string,
      tableSpec: Record<
        string,
        | { type: string; maxlength?: number; nullable?: boolean }
        | string[][]
        | { columns: string[]; indexName: string }[]
      >,
    ) {
      const knex = createKnex({ client, useNullAsDefault: true });

      try {
        return commands._buildTable('test_table', knex, tableSpec as TableDefinition).toString();
      } finally {
        knex.destroy();
      }
    }

    it('gives a binary column with a maxlength a bounded varbinary type on MySQL', function () {
      const ddl = ddlFor('mysql2', {
        to_hash: { type: 'binary', maxlength: 32, nullable: true },
      });

      assert.match(ddl, /`to_hash` varbinary\(32\)/);
    });

    // The bounded type is what makes the column indexable in full: MySQL
    // can only index an unbounded blob with a prefix, and a prefix on a
    // UNIQUE index would enforce uniqueness over the prefix alone.
    it('falls back to an unbounded blob when a binary column has no maxlength', function () {
      const ddl = ddlFor('mysql2', {
        to_hash: { type: 'binary', nullable: true },
      });

      assert.match(ddl, /`to_hash` blob/);
    });

    it('indexes the whole binary column in a unique constraint, without a prefix', function () {
      const ddl = ddlFor('mysql2', {
        owner_id: { type: 'string', maxlength: 24, nullable: true },
        to_hash: { type: 'binary', maxlength: 32, nullable: true },
        '@@UNIQUE_CONSTRAINTS@@': [['owner_id', 'to_hash']],
      });

      // The column has to be bounded for this to be legal: MySQL rejects
      // an unbounded blob in a key without a prefix length (ER_BLOB_KEY_WITHOUT_LENGTH).
      assert.match(ddl, /`to_hash` varbinary\(32\)/);
      assert.match(ddl, /add unique `test_table_owner_id_to_hash_unique`\(`owner_id`, `to_hash`\)/);
    });

    it('uses blob for binary columns on SQLite, which has no bounded binary type', function () {
      const ddl = ddlFor('better-sqlite3', {
        to_hash: { type: 'binary', maxlength: 32, nullable: true },
      });

      assert.match(ddl, /`to_hash` blob/);
    });

    it('still applies maxlength to string columns, defaulting to 191', function () {
      const ddl = ddlFor('mysql2', {
        bounded: { type: 'string', maxlength: 50, nullable: true },
        unbounded: { type: 'string', nullable: true },
      });

      assert.match(ddl, /`bounded` varchar\(50\)/);
      assert.match(ddl, /`unbounded` varchar\(191\)/);
    });

    // The database suites run on MySQL only, so this is what checks SQLite gets the name too.
    it('names an index as the spec says, on both engines', function () {
      const spec = {
        owner_id: { type: 'string', maxlength: 24, nullable: false },
        owner_type: { type: 'string', maxlength: 50, nullable: false },
        '@@INDEXES@@': [{ columns: ['owner_id', 'owner_type'], indexName: 'test_table_owner' }],
      };

      assert.match(
        ddlFor('mysql2', spec),
        /add index `test_table_owner`\(`owner_id`, `owner_type`\)/,
      );
      assert.match(
        ddlFor('better-sqlite3', spec),
        /create index `test_table_owner` on `test_table` \(`owner_id`, `owner_type`\)/,
      );
    });
  });

  describe('createTable', function () {
    it('refuses a column reference not written as table.column', function () {
      const knex = createKnex({ client: 'mysql' });

      for (const references of ['posts', 'ghost.posts.id']) {
        assert.throws(
          () =>
            commands
              ._buildTable('posts_meta', knex, {
                post_id: { type: 'string', maxlength: 24, nullable: false, references },
              })
              .toSQL(),
          /post_id[\s\S]*`table\.column`/,
          references,
        );
      }
    });
  });

  describe('collation of foreign key columns', function () {
    const id = { type: 'string', maxlength: 24, nullable: false } as const;

    function fakeKnex({
      client = 'mysql2',
      connectionSettings = {},
      rows = [] as { tableName: string; columnName: string; collation: string }[],
    } = {}) {
      const queries: { sql: string; bindings: unknown[] }[] = [];
      return {
        queries,
        client: { config: { client }, connectionSettings },
        raw: async (sql: string, bindings: unknown[]) => {
          queries.push({ sql, bindings });
          return [rows, []];
        },
      };
    }

    describe('getForeignKeyCollations', function () {
      it('reads the collation of the column each foreign key references', async function () {
        const knex = fakeKnex({
          rows: [
            { tableName: 'posts', columnName: 'id', collation: 'utf8mb4_general_ci' },
            { tableName: 'members', columnName: 'id', collation: 'utf8mb4_0900_ai_ci' },
          ],
        });

        const collations = await commands._getForeignKeyCollations(
          {
            id,
            post_id: { ...id, references: 'posts.id' },
            member_id: { ...id, references: 'members.id' },
            slug: { type: 'string', maxlength: 191, nullable: false },
          },
          asKnex(knex),
        );

        assert.deepEqual(collations, {
          post_id: 'utf8mb4_general_ci',
          member_id: 'utf8mb4_0900_ai_ci',
        });
        assert.equal(knex.queries.length, 1);
        assert.match(knex.queries[0].sql, /information_schema\.COLUMNS/);
        assert.deepEqual(knex.queries[0].bindings, ['posts', 'id', 'members', 'id']);
      });

      it('pairs each column of a foreign key over several with the one it references', async function () {
        const knex = fakeKnex({
          rows: [
            { tableName: 'fields', columnName: 'namespace', collation: 'utf8mb4_general_ci' },
            { tableName: 'fields', columnName: 'key', collation: 'utf8mb4_bin' },
          ],
        });

        const collations = await commands._getForeignKeyCollations(
          {
            field_namespace: { type: 'string', maxlength: 191, nullable: false },
            field_key: { type: 'string', maxlength: 191, nullable: false },
            '@@FOREIGN_KEYS@@': [
              {
                columns: ['field_namespace', 'field_key'],
                references: { table: 'fields', columns: ['namespace', 'key'] },
              },
            ],
          },
          asKnex(knex),
        );

        assert.deepEqual(collations, {
          field_namespace: 'utf8mb4_general_ci',
          field_key: 'utf8mb4_bin',
        });
        assert.deepEqual(knex.queries[0].bindings, ['fields', 'namespace', 'fields', 'key']);
      });

      it('leaves out a column whose referenced column is not in the database yet', async function () {
        const knex = fakeKnex({
          rows: [{ tableName: 'posts', columnName: 'id', collation: 'utf8mb4_general_ci' }],
        });

        const collations = await commands._getForeignKeyCollations(
          {
            id,
            post_id: { ...id, references: 'posts.id' },
            parent_id: { ...id, references: 'new_table.id' },
          },
          asKnex(knex),
        );

        assert.deepEqual(collations, { post_id: 'utf8mb4_general_ci' });
      });

      it('does not query the database for a table with no foreign keys', async function () {
        const knex = fakeKnex();

        assert.deepEqual(await commands._getForeignKeyCollations({ id }, asKnex(knex)), {});
        assert.equal(knex.queries.length, 0);
      });

      it('does not query SQLite, which has no collations to match', async function () {
        const knex = fakeKnex({ client: 'better-sqlite3' });

        const collations = await commands._getForeignKeyCollations(
          { id, post_id: { ...id, references: 'posts.id' } },
          asKnex(knex),
        );

        assert.deepEqual(collations, {});
        assert.equal(knex.queries.length, 0);
      });

      it('leaves the collation to the one configured for the connection', async function () {
        const knex = fakeKnex({ connectionSettings: { collate: 'utf8mb4_unicode_ci' } });

        const collations = await commands._getForeignKeyCollations(
          { id, post_id: { ...id, references: 'posts.id' } },
          asKnex(knex),
        );

        assert.deepEqual(collations, {});
        assert.equal(knex.queries.length, 0);
      });
    });

    describe('_buildTable', function () {
      it('gives a foreign key column the collation it is passed, and no other column', function () {
        const knex = createKnex({ client: 'mysql2' });

        try {
          const ddl = commands
            ._buildTable(
              'posts_meta',
              knex,
              {
                id,
                post_id: { ...id, references: 'posts.id' },
                slug: { type: 'string', maxlength: 191, nullable: false },
              },
              { post_id: 'utf8mb4_general_ci' },
            )
            .toString();

          assert.match(ddl, /`post_id` varchar\(24\) not null collate 'utf8mb4_general_ci'/);
          assert.equal(ddl.match(/collate/g)?.length, 1);
        } finally {
          knex.destroy();
        }
      });

      it('leaves every column to the default collation when it is passed none', function () {
        const knex = createKnex({ client: 'mysql2' });

        try {
          const ddl = commands
            ._buildTable('posts_meta', knex, {
              id,
              post_id: { ...id, references: 'posts.id' },
            })
            .toString();

          assert.doesNotMatch(ddl, /collate/);
        } finally {
          knex.destroy();
        }
      });
    });
  });

  describe('a column pattern', function () {
    const slug = { type: 'string' as const, maxlength: 191, nullable: false };

    // The database suites run on MySQL only, so this is what covers SQLite.
    it('is left out on SQLite, which has no regular expression function', function () {
      const knex = createKnex({ client: 'better-sqlite3', useNullAsDefault: true });
      try {
        const ddl = commands
          ._buildTable('posts_meta', knex, { slug: { ...slug, pattern: '^[a-z_]+$' } })
          .toString();
        assert.doesNotMatch(ddl, /check/i);
      } finally {
        knex.destroy();
      }
    });

    it('is refused when it is not a regular expression', function () {
      const knex = createKnex({ client: 'mysql' });

      assert.throws(
        () =>
          commands._buildTable('posts_meta', knex, { slug: { ...slug, pattern: '[a-z' } }).toSQL(),
        /slug[\s\S]*A column pattern is a regular expression/,
      );
    });

    it('is refused when MySQL would read it differently', function () {
      const knex = createKnex({ client: 'mysql' });

      for (const pattern of ['^\\w+$', '^[[:lower:]]+$', '^[[a]_]+$', '^[a-z&&b]+$']) {
        assert.throws(
          () => commands._buildTable('posts_meta', knex, { slug: { ...slug, pattern } }).toSQL(),
          /must read the same in MySQL as in JavaScript[\s\S]*"slug"/,
          pattern,
        );
      }
    });
  });

  // The database suites run on MySQL only, so this is what covers SQLite, which can only
  // declare a foreign key while creating the table.
  describe('a foreign key over several columns, on SQLite', function () {
    let knex: ReturnType<typeof createKnex>;

    beforeEach(async function () {
      knex = createKnex({
        client: 'better-sqlite3',
        connection: { filename: ':memory:' },
        useNullAsDefault: true,
      });
      await knex.raw('PRAGMA foreign_keys = ON');

      await commands.createTable('fields', knex, {
        namespace: { type: 'string', maxlength: 191, nullable: false },
        key: { type: 'string', maxlength: 191, nullable: false },
        '@@UNIQUE_CONSTRAINTS@@': [['namespace', 'key']],
      });
      await commands.createTable('field_values', knex, {
        field_namespace: { type: 'string', maxlength: 191, nullable: false },
        field_key: { type: 'string', maxlength: 191, nullable: false },
        value: { type: 'string', maxlength: 191, nullable: false },
        '@@FOREIGN_KEYS@@': [
          {
            columns: ['field_namespace', 'field_key'],
            references: { table: 'fields', columns: ['namespace', 'key'] },
            constraintName: 'field_values_field_foreign',
            cascadeDelete: true,
          },
        ],
      });

      await knex('fields').insert([
        { namespace: 'custom', key: 'company' },
        { namespace: 'app', key: 'phone' },
      ]);
    });

    afterEach(async function () {
      await knex.destroy();
    });

    it('takes a row with it when the row it references is deleted', async function () {
      await knex('field_values').insert([
        { field_namespace: 'custom', field_key: 'company', value: 'Ghost' },
        { field_namespace: 'app', field_key: 'phone', value: '+44' },
      ]);

      await knex('fields').where({ namespace: 'custom', key: 'company' }).del();

      assert.deepEqual(await knex('field_values').pluck('value'), ['+44']);
    });

    it('refuses a row that matches a referenced row one column at a time but not as a pair', async function () {
      await assert.rejects(
        knex('field_values').insert({
          field_namespace: 'custom',
          field_key: 'phone',
          value: '+44',
        }),
        /FOREIGN KEY constraint failed/,
      );
    });
  });

  describe('createViewOrReplace', function () {
    // Guards the portability fix: views must never be created with MySQL's
    // default DEFINER security, which binds them to the migrating account
    // and breaks when a backup is restored under a different MySQL user.
    it('creates the view with SQL SECURITY INVOKER on MySQL', async function () {
      const rawStatements: string[] = [];
      const fakeKnex = {
        client: { config: { client: 'mysql2' } },
        raw: (sql: string) => {
          rawStatements.push(sql);
          return Promise.resolve();
        },
      };

      await commands.createViewOrReplace('my_view', 'SELECT 1 AS one', asKnex(fakeKnex));

      assert.equal(rawStatements.length, 1);
      assert.match(rawStatements[0], /CREATE OR REPLACE SQL SECURITY INVOKER VIEW/);
      assert.match(rawStatements[0], /`my_view`/);
      assert.doesNotMatch(rawStatements[0], /DEFINER/);
    });

    it('uses the plain builder (no security clause) on SQLite', async function () {
      const builderViews: string[] = [];
      const fakeKnex = {
        client: { config: { client: 'sqlite3' } },
        raw: (sql: string) => sql,
        schema: {
          createViewOrReplace: (name: string) => {
            builderViews.push(name);
            return Promise.resolve();
          },
        },
      };

      await commands.createViewOrReplace('my_view', 'SELECT 1 AS one', asKnex(fakeKnex));

      assert.deepEqual(builderViews, ['my_view']);
    });
  });

  describe('addIndex and dropIndex on MySQL', function () {
    // Records the DDL a real MySQL knex would run, without a database.
    function fakeMySQL(error?: Error) {
      const mysql = createKnex({ client: 'mysql2' });
      const statements: string[] = [];
      const fakeKnex = {
        client: mysql.client,
        raw: mysql.raw.bind(mysql),
        schema: {
          table: (tableName: string, callback: (table: Knex.AlterTableBuilder) => void) => {
            if (error) {
              return Promise.reject(error);
            }
            statements.push(mysql.schema.table(tableName, callback).toString());
            return Promise.resolve();
          },
        },
      };
      return { knex: asKnex(fakeKnex), statements };
    }

    const errorWithCode = (code: string) => Object.assign(new Error(code), { code });

    it('names a prefix index after the columns unless given a name', async function () {
      const { knex, statements } = fakeMySQL();

      await commands.addIndex('posts', ['title'], knex, { length: 10 });
      await commands.addIndex('posts', ['title'], knex, { length: 10, indexName: 'title_prefix' });

      assert.deepEqual(statements, [
        'alter table `posts` add index `posts_title_index`(`title` (10))',
        'alter table `posts` add index `title_prefix`(`title` (10))',
      ]);
    });

    it('adds and drops a whole-column index by the given name', async function () {
      const { knex, statements } = fakeMySQL();

      await commands.addIndex('posts', ['status', 'title'], knex, { indexName: 'status_title' });
      await commands.dropIndex('posts', ['status', 'title'], knex, 'status_title');

      assert.deepEqual(statements, [
        'alter table `posts` add index `status_title`(`status`, `title`)',
        'alter table `posts` drop index `status_title`',
      ]);
    });

    it('skips an index that already exists, or is already gone', async function () {
      await commands.addIndex('posts', ['title'], fakeMySQL(errorWithCode('ER_DUP_KEYNAME')).knex);
      await commands.dropIndex(
        'posts',
        ['title'],
        fakeMySQL(errorWithCode('ER_CANT_DROP_FIELD_OR_KEY')).knex,
      );
    });

    it('throws other errors', async function () {
      const { knex } = fakeMySQL(errorWithCode('ER_NO_SUCH_TABLE'));

      await assert.rejects(commands.addIndex('posts', ['title'], knex), /ER_NO_SUCH_TABLE/);
      await assert.rejects(commands.dropIndex('posts', ['title'], knex), /ER_NO_SUCH_TABLE/);
    });
  });

  describe('renameColumn', function () {
    it('uses requested algorithm on MySQL', async function () {
      const rawStatements: string[] = [];
      const fakeKnex = {
        client: { config: { client: 'mysql2' } },
        raw: (sql: string) => {
          rawStatements.push(sql);
          return Promise.resolve();
        },
      };

      await commands.renameColumn(
        'email_batches',
        'provider_id',
        'mailgun_message_id',
        asKnex(fakeKnex),
        {
          algorithm: 'instant',
        },
      );

      assert.deepEqual(rawStatements, [
        'ALTER TABLE `email_batches` RENAME COLUMN `provider_id` TO `mailgun_message_id`, algorithm=instant',
      ]);
    });

    it('does not force an algorithm when none is requested', async function () {
      const rawStatements: string[] = [];
      const fakeKnex = {
        client: { config: { client: 'mysql2' } },
        raw: (sql: string) => {
          rawStatements.push(sql);
          return Promise.resolve();
        },
      };

      await commands.renameColumn('table', 'old_column', 'new_column', asKnex(fakeKnex));

      assert.deepEqual(rawStatements, [
        'ALTER TABLE `table` RENAME COLUMN `old_column` TO `new_column`',
      ]);
    });

    it('retries without the algorithm when the server does not support it', async function () {
      const rawStatements: string[] = [];
      const fakeKnex = {
        client: { config: { client: 'mysql2' } },
        raw: (sql: string) => {
          rawStatements.push(sql);

          if (sql.includes('algorithm=')) {
            const error = Object.assign(
              new Error(
                'ALGORITHM=INSTANT is not supported for this operation. Try ALGORITHM=COPY/INPLACE.',
              ),
              { code: 'ER_ALTER_OPERATION_NOT_SUPPORTED' },
            );
            return Promise.reject(error);
          }

          return Promise.resolve();
        },
      };

      await commands.renameColumn(
        'email_batches',
        'provider_id',
        'mailgun_message_id',
        asKnex(fakeKnex),
        {
          algorithm: 'instant',
        },
      );

      assert.deepEqual(rawStatements, [
        'ALTER TABLE `email_batches` RENAME COLUMN `provider_id` TO `mailgun_message_id`, algorithm=instant',
        'ALTER TABLE `email_batches` RENAME COLUMN `provider_id` TO `mailgun_message_id`',
      ]);
    });

    it('does not retry on unrelated errors', async function () {
      const rawStatements: string[] = [];
      const fakeKnex = {
        client: { config: { client: 'mysql2' } },
        raw: (sql: string) => {
          rawStatements.push(sql);
          const error = Object.assign(new Error("Table 'email_batches' doesn't exist"), {
            code: 'ER_NO_SUCH_TABLE',
          });
          return Promise.reject(error);
        },
      };

      await assert.rejects(
        commands.renameColumn(
          'email_batches',
          'provider_id',
          'mailgun_message_id',
          asKnex(fakeKnex),
          {
            algorithm: 'instant',
          },
        ),
        /doesn't exist/,
      );

      assert.equal(rawStatements.length, 1);
    });
  });
});
