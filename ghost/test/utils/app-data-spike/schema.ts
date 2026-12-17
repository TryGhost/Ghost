import type { Knex } from 'knex';
import { z } from 'zod';
import { output } from './policy';

export const resources = ['site', 'posts', 'users'] as const;
export type Resource = (typeof resources)[number];
export const fields = (resource: Resource) => 'probe_' + resource + '_metafields';
export const values = (resource: Resource) => 'probe_' + resource + '_values';
export const parent = { site: null, posts: 'post_id', users: 'user_id' } as const;

// Only created inside the disposable Vitest worker DB. Policies and subscriptions stand
// in for other projects. The app ID is the stable namespace. The holder is revocable.
export async function setup(db: Knex) {
  if (
    !process.env.GHOST_TEST_DB_WORKER_DATABASE ||
    db.client.database() !== process.env.GHOST_TEST_DB_WORKER_DATABASE
  ) {
    throw new Error('Requires an isolated test worker database');
  }
  await db.schema.createTable('probe_policy', (t) => {
    t.string('installation', 24).primary().references('app_installations.id');
    t.text('approval').notNullable();
    t.string('claim').unique();
    t.integer('revision').notNullable().defaultTo(0);
    t.boolean('blocked').notNullable().defaultTo(false);
  });
  for (const resource of resources) {
    const column = parent[resource];
    await db.schema.createTable(fields(resource), (t) => {
      t.string('namespace', 191).notNullable();
      t.string('field_key', 64).notNullable();
      t.string('type', 32).notNullable();
      t.string('client', 8).notNullable();
      t.string('retention', 16).notNullable();
      t.string('holder', 24).notNullable().references('app_installations.id');
      t.boolean('archived').defaultTo(false).notNullable();
      t.primary(['namespace', 'field_key']);
    });
    await db.schema.createTable(values(resource), (t) => {
      t.string('namespace', 191).notNullable();
      t.string('field_key', 64).notNullable();
      t.string('path', 191).notNullable().defaultTo('');
      t.text('value_text').notNullable();
      t.string('written_by_id', 24).notNullable();
      if (resource === 'site') {
        t.boolean('claim_conflict').notNullable().defaultTo(false);
      }
      if (column) {
        t.string(column, 24)
          .notNullable()
          .references(resource + '.id')
          .onDelete('CASCADE');
        t.index([column, 'namespace']);
      }
      t.primary(['namespace', 'field_key', 'path', ...(column ? [column] : [])]);
      t.foreign(['namespace', 'field_key'], 'probe_' + resource + '_definition')
        .references(['namespace', 'field_key'])
        .inTable(fields(resource))
        .onDelete('CASCADE');
    });
  }
  await db.schema.createTable('probe_secrets', (t) => {
    t.string('installation', 24).references('app_installations.id').notNullable();
    t.string('name', 64).notNullable();
    t.text('envelope').notNullable();
    t.primary(['installation', 'name']);
  });
  await db.schema.createTable('probe_subs', (t) => {
    t.uuid('id').primary();
    t.string('installation', 24).references('app_installations.id').notNullable();
    t.string('topic', 64).notNullable();
    t.unique(['installation', 'topic']);
  });
  await db.schema.createTable('probe_deletions', (t) => {
    t.increments('id');
    t.uuid('subscription')
      .references('probe_subs.id')
      .onDelete('CASCADE')
      .onUpdate('CASCADE')
      .notNullable();
    t.string('post_id', 24).notNullable();
    // A null snapshot is a durable gap, never an empty or partial delivery.
    t.text('snapshot', 'mediumtext').nullable();
  });
  // Probe capture before MySQL removes values. Keep a single subscriber's complete
  // representation, even for an empty post. No post FK on the queue itself.
  // Check structure before projecting individual keys. Otherwise an array
  // or unknown section could turn into an apparently complete empty object.
  const shape = z.toJSONSchema(output.omit({ well_known: true }), { target: 'draft-7' });
  await db.raw(
    `CREATE TRIGGER probe_before_delete BEFORE DELETE ON posts FOR EACH ROW
    INSERT INTO probe_deletions(subscription,post_id,snapshot)
    SELECT s.id, OLD.id, IF(EXISTS(
      SELECT 1 FROM probe_posts_values v JOIN probe_posts_metafields f USING (namespace,field_key)
      WHERE v.post_id=OLD.id AND f.holder=s.installation AND f.archived=0
        AND ((f.type='output' AND IF(JSON_VALID(v.value_text),
          NOT JSON_SCHEMA_VALID(?,v.value_text),true))
          OR (f.type='boolean' AND BINARY v.value_text NOT IN ('true','false')))
    ),NULL,JSON_MERGE_PATCH(
      JSON_OBJECT('reason','deleted','metafields',COALESCE((
        SELECT JSON_OBJECTAGG(v.field_key,CAST(
          IF(f.type='boolean',v.value_text,JSON_QUOTE(v.value_text)) AS JSON))
        FROM probe_posts_values v JOIN probe_posts_metafields f USING (namespace,field_key)
        WHERE v.post_id=OLD.id AND f.holder=s.installation AND f.archived=0 AND f.type<>'output'
      ),JSON_OBJECT())),
      COALESCE((
        SELECT JSON_OBJECT(
          'web_metadata',IF(JSON_EXTRACT(p.approval,'$.metadata')=true,
            JSON_EXTRACT(v.value_text,'$.web_metadata'),NULL),
          'code_injection',IF(JSON_EXTRACT(p.approval,'$.injection')=true,
            JSON_EXTRACT(v.value_text,'$.code_injection'),NULL))
        FROM probe_posts_values v JOIN probe_posts_metafields f USING (namespace,field_key)
        WHERE v.post_id=OLD.id AND f.holder=s.installation AND f.archived=0 AND f.type='output'
      ),JSON_OBJECT())
    ))
    FROM probe_subs s JOIN probe_policy p USING (installation)
    JOIN app_installations a ON a.id=s.installation
    JOIN app_installation_manifests m ON m.id=a.manifest_id
    WHERE a.status='active' AND p.blocked=0 AND JSON_CONTAINS(m.manifest,'"post:read"','$.scopes')
      AND s.topic=IF(OLD.type='page','page.deleted','post.deleted')`,
    [JSON.stringify(shape)],
  );
}

export async function teardown(db: Knex) {
  await db.raw('DROP TRIGGER IF EXISTS probe_before_delete');
  for (const name of [
    'probe_deletions',
    'probe_subs',
    'probe_secrets',
    ...resources.flatMap((r) => [values(r), fields(r)]),
    'probe_policy',
  ]) {
    await db.schema.dropTableIfExists(name);
  }
}
