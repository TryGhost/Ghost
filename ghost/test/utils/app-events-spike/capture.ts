import type { Knex } from 'knex';

const actions = [
  'added',
  'edited',
  'deleted',
  'published',
  'unpublished',
  'scheduled',
  'rescheduled',
  'unscheduled',
];
export const catalogue = new Map([
  ...['post', 'page'].flatMap((type) =>
    actions.map((action) => [type + '.' + action, 'post:read'] as const),
  ),
  ...['added', 'edited', 'deleted'].map((action) => ['tag.' + action, 'tag:read'] as const),
]);

// MySQL-only experiment. A shared lock orders writes against subscription changes,
// including when no subscription exists yet. The transaction holds it through commit.
function trigger(table: string, operation: string, events: string) {
  const timing = operation === 'DELETE' ? 'BEFORE' : 'AFTER';
  return `CREATE TRIGGER spike_${table}_${operation} ${timing} ${operation} ON ${table}
    FOR EACH ROW BEGIN
      DECLARE boundary_id INT;
      SELECT id INTO boundary_id FROM spike_boundary WHERE id=1 FOR SHARE;
      ${events}
    END`;
}

function emit(row: 'NEW' | 'OLD', action: string, source: 'post' | 'tag' | 'conversion' = 'post') {
  const type = source === 'tag' ? "'tag'" : row + '.type';
  const reason =
    action === 'deleted' ? (source === 'conversion' ? "'converted'" : "'deleted'") : 'NULL';
  return `CALL spike_capture(CONCAT(${type}, '.${action}'), ${row}.id, ${row}.updated_at, ${reason});`;
}

const triggers = [
  trigger(
    'posts',
    'INSERT',
    `
    ${emit('NEW', 'added')}
    IF NEW.status='published' THEN ${emit('NEW', 'published')}
    ELSEIF NEW.status='scheduled' THEN ${emit('NEW', 'scheduled')} END IF;`,
  ),
  trigger(
    'posts',
    'UPDATE',
    `
    IF OLD.type <> NEW.type THEN
      IF OLD.status='published' THEN ${emit('OLD', 'unpublished')}
      ELSEIF OLD.status='scheduled' THEN ${emit('OLD', 'unscheduled')} END IF;
      ${emit('OLD', 'deleted', 'conversion')} ${emit('NEW', 'added')}
      IF NEW.status='published' THEN ${emit('NEW', 'published')}
      ELSEIF NEW.status='scheduled' THEN ${emit('NEW', 'scheduled')} END IF;
    ELSE
      ${emit('NEW', 'edited')}
      IF OLD.status='published' AND NEW.status<>'published' THEN ${emit('NEW', 'unpublished')} END IF;
      IF NEW.status='published' AND OLD.status<>'published' THEN ${emit('NEW', 'published')} END IF;
      IF NEW.status='scheduled' AND OLD.status<>'scheduled' THEN ${emit('NEW', 'scheduled')}
      ELSEIF OLD.status='scheduled' AND NEW.status NOT IN ('scheduled','published') THEN ${emit('NEW', 'unscheduled')}
      ELSEIF NEW.status='scheduled' AND NOT (NEW.published_at <=> OLD.published_at) THEN
        ${emit('NEW', 'rescheduled')}
      END IF;
    END IF;`,
  ),
  trigger(
    'posts',
    'DELETE',
    `
    IF OLD.status='published' THEN ${emit('OLD', 'unpublished')} END IF;
    ${emit('OLD', 'deleted')}`,
  ),
  trigger('tags', 'INSERT', emit('NEW', 'added', 'tag')),
  trigger('tags', 'UPDATE', emit('NEW', 'edited', 'tag')),
  trigger('tags', 'DELETE', emit('OLD', 'deleted', 'tag')),
  // Every cancellation path deletes outbox rows. Keep accounting in one place.
  `CREATE TRIGGER spike_grow AFTER INSERT ON spike_outbox FOR EACH ROW
    UPDATE spike_usage SET pending=pending+1, bytes=bytes+NEW.snapshot_bytes WHERE installation=NEW.installation`,
  `CREATE TRIGGER spike_shrink AFTER DELETE ON spike_outbox FOR EACH ROW
    UPDATE spike_usage SET pending=pending-1, bytes=bytes-OLD.snapshot_bytes WHERE installation=OLD.installation`,
  // An old snapshot cannot become deliverable again if the namespace returns later.
  `CREATE TRIGGER spike_unbind BEFORE UPDATE ON spike_targets FOR EACH ROW BEGIN
    IF NOT (OLD.namespace_id <=> NEW.namespace_id) THEN
      DELETE FROM spike_outbox WHERE installation=OLD.installation AND snapshot_owner IS NOT NULL;
      IF ROW_COUNT()>0 THEN
        SET NEW.reason='revoked', NEW.gaps=OLD.gaps+1,
          NEW.first_gap=COALESCE(OLD.first_gap, UTC_TIMESTAMP(3)), NEW.last_gap=UTC_TIMESTAMP(3);
      END IF;
    END IF;
  END`,
  // Lifecycle writers lock the installation, then the boundary. Capture only
  // reads the resulting authorized selection and never locks Core's installation.
  `CREATE TRIGGER spike_retire AFTER UPDATE ON app_installations FOR EACH ROW BEGIN
    DECLARE boundary_id INT;
    SELECT id INTO boundary_id FROM spike_boundary WHERE id=1 FOR UPDATE;
    UPDATE spike_targets SET active=(NEW.status='active') WHERE installation=NEW.id;
    IF NEW.status='active' AND NEW.manifest_id <> OLD.manifest_id THEN
      DELETE s FROM spike_subs s
        JOIN app_installation_manifests current_manifest ON current_manifest.id=NEW.manifest_id
        JOIN app_installation_manifests previous_manifest ON previous_manifest.id=OLD.manifest_id
        WHERE s.installation=NEW.id AND (
          NOT (BINARY current_manifest.backend_key_thumbprint <=> BINARY previous_manifest.backend_key_thumbprint)
          OR BINARY current_manifest.manifest_url <> BINARY previous_manifest.manifest_url
          OR NOT JSON_CONTAINS(current_manifest.manifest, JSON_QUOTE(s.permission), '$.scopes')
        );
      IF ROW_COUNT()>0 THEN
        DELETE d FROM spike_outbox d LEFT JOIN spike_subs s ON s.id=d.subscription
          WHERE d.installation=NEW.id AND d.subscription IS NOT NULL AND s.id IS NULL;
        UPDATE spike_targets SET revision=revision+1, reason='revoked', gaps=gaps+1,
          first_gap=COALESCE(first_gap,UTC_TIMESTAMP(3)), last_gap=UTC_TIMESTAMP(3)
          WHERE installation=NEW.id;
      END IF;
    END IF;
    IF NEW.status <> 'active' AND NEW.status <> OLD.status THEN
      UPDATE spike_targets SET revision=revision+1 WHERE installation=NEW.id;
      DELETE FROM spike_outbox WHERE installation=NEW.id AND topic <> 'uninstall';
      IF NEW.status='uninstalled' THEN
        DELETE FROM spike_subs WHERE installation=NEW.id;
        INSERT INTO spike_outbox (installation, topic, object_id, occurred)
          SELECT installation, 'uninstall', NEW.id, UTC_TIMESTAMP(3)
          FROM spike_targets WHERE installation=NEW.id AND contacted=1;
      ELSE
        UPDATE spike_subs SET id=UUID() WHERE installation=NEW.id;
        UPDATE spike_targets SET reason='suspended', gaps=gaps+1,
          first_gap=COALESCE(first_gap,UTC_TIMESTAMP(3)), last_gap=UTC_TIMESTAMP(3)
          WHERE installation=NEW.id;
      END IF;
    END IF;
  END`,
];

export async function setup(db: Knex) {
  await db.raw('CREATE TABLE spike_boundary (id INT PRIMARY KEY)');
  await db('spike_boundary').insert({ id: 1 });
  await db.raw(`CREATE TABLE spike_usage (
    installation CHAR(24) PRIMARY KEY, pending INT UNSIGNED DEFAULT 0, bytes INT UNSIGNED DEFAULT 0
  )`);
  await db.raw(`CREATE TABLE spike_targets (
    active BOOLEAN NOT NULL DEFAULT TRUE,
    installation CHAR(24) PRIMARY KEY, destination VARCHAR(512), thumbprint VARCHAR(128),
    namespace_id CHAR(36) UNIQUE, snapshot_budget INT UNSIGNED DEFAULT 16777216,
    revision INT DEFAULT 0, contacted BOOLEAN DEFAULT FALSE, capacity INT DEFAULT 10000,
    gaps INT DEFAULT 0, reason VARCHAR(64), first_gap DATETIME(3), last_gap DATETIME(3)
  )`);
  // Test stand-in for app metafields. Match the actual parent column's collation
  // so the server enforces the foreign key even on a non-default test database.
  const column = await db('information_schema.columns')
    .whereRaw("table_schema=DATABASE() AND table_name='posts' AND column_name='id'")
    .first('collation_name as collation');
  await db.raw(
    `CREATE TABLE spike_post_fields (
    post_id VARCHAR(24) COLLATE ?? NOT NULL,
    namespace_id CHAR(36) NOT NULL, field_key VARCHAR(128) NOT NULL,
    field_value JSON NOT NULL, secret BOOLEAN NOT NULL, cleanup BOOLEAN NOT NULL,
    PRIMARY KEY (post_id, namespace_id, field_key),
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
  )`,
    [column.collation],
  );
  await db.raw(`CREATE TABLE spike_subs (
    id CHAR(36) PRIMARY KEY, installation CHAR(24), topic VARCHAR(64), permission VARCHAR(32),
    UNIQUE(installation, topic)
  )`);
  await db.raw(`CREATE TABLE spike_outbox (
    id BIGINT PRIMARY KEY AUTO_INCREMENT, installation CHAR(24), subscription CHAR(36),
    topic VARCHAR(64), object_id CHAR(24), updated DATETIME, occurred DATETIME(3),
    deletion_reason VARCHAR(16), snapshot_owner CHAR(36), snapshot JSON,
    snapshot_bytes INT UNSIGNED DEFAULT 0, incomplete BOOLEAN DEFAULT FALSE,
    attempts INT DEFAULT 0, due BIGINT DEFAULT 0, lease BIGINT DEFAULT 0, claim CHAR(36),
    INDEX (installation, object_id, id), INDEX (due)
  )`);
  // MySQL serializes each pair with ": " and ", ". The two braces replace the
  // last separator. Measure before aggregating so oversized values stay out.
  const pairBytes =
    'OCTET_LENGTH(JSON_QUOTE(field_key))+4+OCTET_LENGTH(CAST(field_value AS CHAR CHARACTER SET utf8mb4))';
  // Equivalent to recording recipients in every writer. This deliberately pays
  // a per-installation lock for a hard cap. No network I/O in content writes.
  await db.raw(`CREATE PROCEDURE spike_capture(IN event_name VARCHAR(64), IN resource CHAR(24), IN modified DATETIME, IN cause VARCHAR(16))
    BEGIN
      DECLARE done BOOLEAN DEFAULT FALSE;
      DECLARE target CHAR(24);
      DECLARE sid CHAR(36);
      DECLARE cap INT;
      DECLARE pending INT;
      DECLARE owner_id CHAR(36);
      DECLARE budget INT;
      DECLARE available INT;
      DECLARE full_size BIGINT;
      DECLARE has_ordinary BOOLEAN;
      DECLARE fields JSON;
      DECLARE partial_snapshot BOOLEAN;
      DECLARE recipients CURSOR FOR
        SELECT s.installation, s.id FROM spike_subs s
        JOIN spike_targets t ON s.installation=t.installation
        WHERE s.topic=event_name AND t.active=1
        ORDER BY s.installation FOR UPDATE OF t FOR SHARE OF s;
      DECLARE CONTINUE HANDLER FOR NOT FOUND SET done=TRUE;
      OPEN recipients;
      capture_loop: LOOP
        FETCH recipients INTO target, sid;
        IF done THEN LEAVE capture_loop; END IF;
        SELECT capacity, namespace_id, snapshot_budget INTO cap, owner_id, budget
          FROM spike_targets WHERE installation=target FOR UPDATE;
        SELECT u.pending, GREATEST(0, budget - CAST(u.bytes AS SIGNED)) INTO pending, available
          FROM spike_usage u WHERE u.installation=target FOR UPDATE;
        IF pending >= cap THEN
          UPDATE spike_targets SET reason='overflow', gaps=gaps+1,
            first_gap=COALESCE(first_gap,UTC_TIMESTAMP(3)), last_gap=UTC_TIMESTAMP(3)
            WHERE installation=target;
        ELSE
          SET fields=NULL, partial_snapshot=FALSE;
          IF cause='deleted' AND event_name IN ('post.deleted','page.deleted') AND owner_id IS NOT NULL THEN
            SELECT COALESCE(SUM(${pairBytes}),0), COUNT(*)>COALESCE(SUM(cleanup),0)
              INTO full_size, has_ordinary FROM spike_post_fields
              WHERE post_id=resource AND namespace_id=owner_id AND secret=0 FOR SHARE;
            -- Only cleanup keys may spend the final eighth of the installation budget.
            SET partial_snapshot=full_size>LEAST(16384,available)
              OR (has_ordinary AND full_size>available-FLOOR(budget/8));
            IF full_size>0 THEN
              -- Keep as many complete cleanup values as fit, smallest first.
              SELECT JSON_OBJECTAGG(field_key,field_value) INTO fields FROM (
                SELECT field_key,field_value,SUM(${pairBytes}) OVER (ORDER BY ${pairBytes},field_key) AS running_size
                FROM spike_post_fields
                WHERE post_id=resource AND namespace_id=owner_id AND secret=0
                  AND (NOT partial_snapshot OR cleanup=1) FOR SHARE
              ) AS candidate WHERE running_size<=LEAST(16384,available);
            END IF;
            IF partial_snapshot THEN
              UPDATE spike_targets SET reason='snapshot-overflow', gaps=gaps+1,
                first_gap=COALESCE(first_gap,UTC_TIMESTAMP(3)), last_gap=UTC_TIMESTAMP(3)
                WHERE installation=target;
            END IF;
          END IF;
          INSERT INTO spike_outbox (installation, subscription, topic, object_id, updated, occurred,
            deletion_reason, snapshot_owner, snapshot, snapshot_bytes, incomplete)
          VALUES (target, sid, event_name, resource, modified, UTC_TIMESTAMP(3),
            cause, IF(fields IS NULL,NULL,owner_id), fields,
            COALESCE(OCTET_LENGTH(CAST(fields AS CHAR CHARACTER SET utf8mb4)),0), partial_snapshot);
        END IF;
      END LOOP;
      CLOSE recipients;
    END`);
  for (const statement of triggers) {
    await db.raw(statement);
  }
}

export async function teardown(db: Knex) {
  for (const statement of triggers) {
    await db.raw('DROP TRIGGER IF EXISTS ' + statement.split(' ')[2]);
  }
  await db.raw('DROP PROCEDURE IF EXISTS spike_capture');
  for (const name of [
    'spike_post_fields',
    'spike_outbox',
    'spike_usage',
    'spike_subs',
    'spike_targets',
    'spike_boundary',
  ]) {
    await db.schema.dropTableIfExists(name);
  }
}
