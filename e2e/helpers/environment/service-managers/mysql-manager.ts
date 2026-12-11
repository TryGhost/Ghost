import Docker from 'dockerode';
import baseDebug from '@tryghost/debug';
import logging from '@tryghost/logging';
import {
  E2E_BASE_DATABASE,
  E2E_DATABASE_PREFIX,
  E2E_TEMPLATE_DATABASE,
} from '@/helpers/environment/constants';
import { PassThrough } from 'stream';
import type { Container } from 'dockerode';

const debug = baseDebug('e2e:MySQLManager');

// Every checkout's runs share the MySQL container's /tmp
const SNAPSHOT_PATH = `/tmp/${E2E_BASE_DATABASE}.sql`;

// Ends each SQL heredoc in the reset script, so it must never appear as a line of SQL
const HEREDOC_END = 'E2E_SQL';

interface ContainerWithModem extends Container {
  modem: {
    demuxStream(
      stream: NodeJS.ReadableStream,
      stdout: NodeJS.WritableStream,
      stderr: NodeJS.WritableStream,
    ): void;
  };
}

interface TemplateTable {
  name: string;
  autoIncrement: string | null;
}

interface ResetIdentity {
  siteUuid: string;
  ownerEmail: string;
  stripe?: {
    secretKey: string;
    publishableKey: string;
  };
}

function sqlString(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

function heredoc(sql: string): string {
  return `<<'${HEREDOC_END}'\n${sql}\n${HEREDOC_END}`;
}

/**
 * Manages MySQL operations for E2E tests.
 * Handles the snapshot, the template database restored from it, and resetting
 * each worker's database to the template.
 */
export class MySQLManager {
  private readonly docker: Docker;
  private readonly containerName: string;
  private templateTables: TemplateTable[] | null = null;
  // Worker databases this process has restored from the snapshot, which only
  // then may be reset by copying rows
  private readonly restoredDatabases = new Set<string>();

  constructor(containerName: string = 'ghost-dev-mysql') {
    this.docker = new Docker();
    this.containerName = containerName;
  }

  /**
   * Bring a worker's database to the template's state, then give it this
   * environment's site UUID, owner email and Stripe keys.
   *
   * Nothing may be connected to the database: remove the Ghost using it first.
   * The first reset in a process, and any reset whose tables, columns or
   * indexes differ from the template, restores the snapshot. Later resets
   * replace every table's rows in one transaction, which avoids the DDL that
   * dominates a restore.
   */
  async resetDatabase(database: string, identity: ResetIdentity): Promise<void> {
    debug('Resetting database:', database);
    try {
      const tables = await this.getTemplateTables();
      const output = await this.exec(
        this.buildResetScript(database, tables, identity, !this.restoredDatabases.has(database)),
      );
      this.restoredDatabases.add(database);
      debug('Database reset:', database, 'via', output.split('\n').pop());
    } catch (error) {
      this.restoredDatabases.delete(database);
      logging.error('Failed to reset test database:', error);
      throw error instanceof Error
        ? error
        : new Error(`Failed to reset test database: ${String(error)}`);
    }
  }

  async createDatabase(databaseName: string): Promise<void> {
    debug('Creating database:', databaseName);

    await this.exec(
      'mysql -uroot -proot -e "CREATE DATABASE IF NOT EXISTS \\`' + databaseName + '\\`;"',
    );

    debug('Database created:', databaseName);
  }

  async dropDatabase(database: string): Promise<void> {
    debug('Dropping database if exists:', database);

    await this.exec('mysql -uroot -proot -e "DROP DATABASE IF EXISTS \\`' + database + '\\`;"');

    debug('Database dropped (if existed):', database);
  }

  async dropDatabases(databaseNames: string[]): Promise<void> {
    for (const database of databaseNames) {
      await this.dropDatabase(database);
    }

    debug('All test databases cleaned up');
  }

  /**
   * Used for cleanup of leftover databases from interrupted tests.
   * This removes this checkout's base, template and worker databases, and the
   * per-test databases named by a site UUID that earlier versions created.
   */
  async dropAllTestDatabases(): Promise<void> {
    try {
      debug('Finding all test databases to clean up...');

      const query = `SELECT schema_name FROM information_schema.schemata WHERE schema_name REGEXP '^${E2E_DATABASE_PREFIX}(base|template|worker_[0-9]+|[0-9a-f]{8}(_[0-9a-f]{4}){3}_[0-9a-f]{12})$'`;
      const output = await this.exec(`mysql -uroot -proot -N -e "${query}"`);

      const databaseNames = this.parseDatabaseNames(output);
      if (databaseNames === null) {
        return;
      }

      await this.dropDatabases(databaseNames);
    } catch (error) {
      // Don't throw - we want to continue with setup even if MySQL cleanup fails
      debug('Failed to clean up test databases (MySQL may not be running):', error);
    }
  }

  async createSnapshot(
    sourceDatabase: string = 'ghost_testing',
    outputPath: string = SNAPSHOT_PATH,
  ): Promise<void> {
    logging.info('Creating database snapshot...');

    await this.exec(
      `mysqldump -uroot -proot --opt --single-transaction ${sourceDatabase} > ${outputPath}`,
    );

    logging.info('Database snapshot created');
  }

  /**
   * Restore the snapshot into the template database that worker databases are
   * reset from. It comes from the snapshot rather than the base database
   * because the global setup's Ghost keeps running against the base database.
   */
  async createTemplateDatabase(snapshotPath: string = SNAPSHOT_PATH): Promise<void> {
    debug('Creating template database from snapshot:', E2E_TEMPLATE_DATABASE);

    await this.dropDatabase(E2E_TEMPLATE_DATABASE);
    await this.createDatabase(E2E_TEMPLATE_DATABASE);
    await this.exec(`mysql -uroot -proot ${E2E_TEMPLATE_DATABASE} < ${snapshotPath}`);

    debug('Template database created:', E2E_TEMPLATE_DATABASE);
  }

  async deleteSnapshot(snapshotPath: string = SNAPSHOT_PATH): Promise<void> {
    try {
      debug('Deleting MySQL snapshot:', snapshotPath);

      await this.exec(`rm -f ${snapshotPath}`);

      debug('MySQL snapshot deleted');
    } catch (error) {
      // Don't throw - we want to continue with setup even if snapshot deletion fails
      debug('Failed to delete MySQL snapshot (MySQL may not be running):', error);
    }
  }

  async recreateBaseDatabase(database: string = 'ghost_testing'): Promise<void> {
    debug('Recreating base database:', database);

    await this.dropDatabase(database);
    await this.createDatabase(database);

    debug('Base database recreated:', database);
  }

  private parseDatabaseNames(text: string) {
    if (!text.trim()) {
      debug('No test databases found to clean up');
      return null;
    }

    const databaseNames = text
      .trim()
      .split('\n')
      .filter((db) => db.trim());

    if (databaseNames.length === 0) {
      debug('No test databases found to clean up');
      return null;
    }

    debug(`Found ${databaseNames.length} test database(s) to clean up:`, databaseNames);

    return databaseNames;
  }

  private async getTemplateTables(): Promise<TemplateTable[]> {
    if (this.templateTables) {
      return this.templateTables;
    }

    // information_schema caches AUTO_INCREMENT for a day unless told not to.
    // Views can't be reset, and Ghost's schema has one.
    const output = await this.exec(
      `mysql -uroot -proot -N ${heredoc(`SET SESSION information_schema_stats_expiry = 0;
SELECT table_name, IFNULL(auto_increment, '') FROM information_schema.tables
WHERE table_schema = '${E2E_TEMPLATE_DATABASE}' AND table_type = 'BASE TABLE' ORDER BY table_name;`)}`,
    );
    const tables = output
      .split('\n')
      .filter((line) => line.trim())
      .map((line) => {
        const [name, autoIncrement] = line.split('\t');
        return { name, autoIncrement: autoIncrement || null };
      });

    if (tables.length === 0) {
      throw new Error(`Template database ${E2E_TEMPLATE_DATABASE} has no tables`);
    }

    this.templateTables = tables;
    return tables;
  }

  private buildResetScript(
    database: string,
    tables: TemplateTable[],
    identity: ResetIdentity,
    restore: boolean,
  ): string {
    const template = E2E_TEMPLATE_DATABASE;

    // A Ghost removed without closing its connections, or a reset whose
    // process died, would otherwise hold locks on the database's rows
    const killConnections = `SELECT DISTINCT CONCAT('KILL ', t.processlist_id, ';')
FROM performance_schema.threads t
WHERE t.processlist_id IS NOT NULL AND t.processlist_id <> CONNECTION_ID()
  AND (t.processlist_db = '${database}' OR t.thread_id IN (
    SELECT owner_thread_id FROM performance_schema.metadata_locks WHERE object_schema = '${database}'));`;

    const difference = (view: string, columns: string) =>
      `(SELECT COUNT(*) FROM (
  (SELECT ${columns} FROM information_schema.${view} WHERE table_schema = '${database}')
  EXCEPT (SELECT ${columns} FROM information_schema.${view} WHERE table_schema = '${template}')
) a) + (SELECT COUNT(*) FROM (
  (SELECT ${columns} FROM information_schema.${view} WHERE table_schema = '${template}')
  EXCEPT (SELECT ${columns} FROM information_schema.${view} WHERE table_schema = '${database}')
) b)`;
    const schemaDrift = `SELECT ${[
      difference('tables', 'table_name, table_type, engine, table_collation'),
      difference(
        'columns',
        'table_name, column_name, ordinal_position, column_type, is_nullable, column_default, collation_name, extra, generation_expression',
      ),
      difference(
        'statistics',
        'table_name, index_name, seq_in_index, column_name, non_unique, sub_part, expression',
      ),
      difference('table_constraints', 'table_name, constraint_name, constraint_type'),
    ].join('\n+ ')};`;

    const session = `SET SESSION sql_mode = 'NO_AUTO_VALUE_ON_ZERO', foreign_key_checks = 0,
  transaction_isolation = 'READ-COMMITTED', innodb_lock_wait_timeout = 30, lock_wait_timeout = 30;`;

    const identityStatements = [
      `UPDATE settings SET value = ${sqlString(identity.siteUuid)} WHERE \`key\` = 'site_uuid';`,
      // Mailpit is shared between test databases, so each owner gets its own address.
      `UPDATE users u JOIN roles_users ru ON ru.user_id = u.id JOIN roles r ON r.id = ru.role_id
  SET u.email = ${sqlString(identity.ownerEmail)} WHERE r.name = 'Owner';`,
    ];
    if (identity.stripe) {
      identityStatements.push(`INSERT INTO settings (id, \`group\`, \`key\`, value, type, flags, created_at, updated_at) VALUES
  (SUBSTRING(REPLACE(UUID(), '-', ''), 1, 24), 'members', 'stripe_secret_key', ${sqlString(identity.stripe.secretKey)}, 'string', NULL, NOW(), NOW()),
  (SUBSTRING(REPLACE(UUID(), '-', ''), 1, 24), 'members', 'stripe_publishable_key', ${sqlString(identity.stripe.publishableKey)}, 'string', NULL, NOW(), NOW())
  ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = NOW();`);
    }

    const copyRows = tables
      .map(
        ({ name }) =>
          `DELETE FROM \`${name}\`;\nINSERT INTO \`${name}\` SELECT * FROM \`${template}\`.\`${name}\`;`,
      )
      .join('\n');
    // DELETE keeps a table's counter, and ALTER TABLE commits, so this follows the copy
    const resetCounters = tables
      .filter(({ autoIncrement }) => autoIncrement !== null)
      .map(
        ({ name, autoIncrement }) => `ALTER TABLE \`${name}\` AUTO_INCREMENT = ${autoIncrement};`,
      )
      .join('\n');

    // A reset outlives a worker that timed out, so resets of one database take
    // turns; the image has no flock, and a dead owner's lock is taken over
    const lock = `/tmp/${database}.reset.lock`;

    return `set -e
m() { mysql -uroot -proot "$@"; }

waited=0
until mkdir ${lock} 2>/dev/null; do
  owner=$(cat ${lock}/pid 2>/dev/null || true)
  if { [ -n "$owner" ] && ! kill -0 "$owner" 2>/dev/null; } || { [ -z "$owner" ] && [ "$waited" -ge 50 ]; }; then
    rm -rf ${lock}
    continue
  fi
  [ "$waited" -lt 1200 ] || { echo "Timed out waiting for ${lock}" >&2; exit 1; }
  sleep 0.1
  waited=$((waited + 1))
done
echo $$ > ${lock}/pid
trap 'rm -rf ${lock}' EXIT

restore() {
  m ${heredoc(`SET SESSION lock_wait_timeout = 30;
DROP DATABASE IF EXISTS \`${database}\`;
CREATE DATABASE \`${database}\`;`)}
  m ${database} < ${SNAPSHOT_PATH}
  m ${database} ${heredoc(`${session}
START TRANSACTION;
${identityStatements.join('\n')}
COMMIT;`)}
  echo restore
}

copy() {
  m ${database} ${heredoc(`${session}
START TRANSACTION;
${copyRows}
${identityStatements.join('\n')}
COMMIT;
${resetCounters}`)}
  echo copy
}

kills=$(m -N <<'${HEREDOC_END}'
${killConnections}
${HEREDOC_END}
)
# A connection can close before its KILL runs
[ -z "$kills" ] || echo "$kills" | m --force >/dev/null 2>&1 || true

${
  restore
    ? 'restore'
    : `drift=$(m -N ${heredoc(schemaDrift)}
)
if [ "$drift" = "0" ]; then copy; else restore; fi`
}`;
  }

  private async exec(command: string) {
    const container = this.docker.getContainer(this.containerName);
    return await this.execInContainer(container, command);
  }

  /**
   * Execute a command in a container and wait for completion
   *
   * This is primarily needed to run CLI commands like mysqldump inside the container
   *
   * Dockerode's exec API is a bit low-level and requires some boilerplate to handle the streams
   * and detect errors, so we encapsulate that complexity here.
   *
   * @param container - The Docker container to execute the command in
   * @param command - The shell command to execute
   * @returns The command output
   * @throws Error if the command fails
   */
  private async execInContainer(container: Container, command: string): Promise<string> {
    const exec = await container.exec({
      Cmd: ['sh', '-c', command],
      AttachStdout: true,
      AttachStderr: true,
      Tty: false,
    });

    const stream = await exec.start({
      hijack: true,
      stdin: false,
    });

    // Demultiplex the stream into separate stdout and stderr
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];

    const stdoutStream = new PassThrough();
    const stderrStream = new PassThrough();

    stdoutStream.on('data', (chunk: Buffer) => stdoutChunks.push(chunk));
    stderrStream.on('data', (chunk: Buffer) => stderrChunks.push(chunk));

    // Use Docker modem's demuxStream to separate stdout and stderr
    (container as ContainerWithModem).modem.demuxStream(stream, stdoutStream, stderrStream);

    // Wait for the stream to end
    await new Promise<void>((resolve, reject) => {
      stream.on('end', () => resolve());
      stream.on('error', reject);
    });

    // Get the exit code from exec inspection
    const execInfo = await exec.inspect();
    const exitCode = execInfo.ExitCode;

    const stdout = Buffer.concat(stdoutChunks).toString('utf8').trim();
    const stderr = Buffer.concat(stderrChunks).toString('utf8').trim();

    if (exitCode !== 0) {
      throw new Error(
        `Command failed with exit code ${exitCode}: ${command}\n` +
          `STDOUT: ${stdout}\n` +
          `STDERR: ${stderr}`,
      );
    }

    return stdout;
  }
}
