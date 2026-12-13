import fs from 'node:fs';
import os from 'node:os';
import type { Knex } from 'knex';
import errors from '@tryghost/errors';
import logging from '@tryghost/logging';
import config from '../../../shared/config';

const betterSqlitePatches = require('./better-sqlite3-patches');

/**
 * The slice of `database` config this module reads. Wider than the schema's
 * type, as the raw tree is used when validation fails.
 */
export interface DatabaseConfig {
  client?: string;
  connection?: Record<string, unknown>;
  useNullAsDefault?: boolean;
  [key: string]: unknown;
}

/** A `uri` query option, parsed like mysql2 does: JSON where possible, otherwise the string. */
function uriOption(uri: URL | null, key: string): unknown {
  const value = uri?.searchParams.get(key);
  if (value === null || value === undefined) {
    return undefined;
  }
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

/**
 * mysql2 3.26 refuses caching_sha2_password full auth over plain TCP unless
 * `allowPublicKeyRetrieval` is set. Default it on when the connection has no
 * TLS or pinned key and the option isn't set anywhere.
 *
 * @TODO: Ghost 7.0 - drop or revisit this fallback, so plaintext MySQL sites
 * opt in themselves. Breaking for sites without TLS or a pinned key.
 */
function applyPublicKeyRetrievalDefault(connection: Record<string, unknown>): void {
  const uri =
    typeof connection.uri === 'string' && URL.canParse(connection.uri)
      ? new URL(connection.uri)
      : null;
  const uriSetsRetrieval = Boolean(uri?.searchParams.has('allowPublicKeyRetrieval'));

  if (Object.hasOwn(connection, 'allowPublicKeyRetrieval')) {
    // mysql2 lets a `uri` value override a falsy top-level one, so keep only the top-level one
    if (uri && uriSetsRetrieval) {
      uri.searchParams.delete('allowPublicKeyRetrieval');
      connection.uri = uri.toString();
    }
    return;
  }

  const hasTls = [
    connection.ssl,
    connection.serverPublicKey,
    uriOption(uri, 'ssl'),
    uriOption(uri, 'serverPublicKey'),
  ].some(Boolean);

  if (!hasTls && !uriSetsRetrieval) {
    connection.allowPublicKeyRetrieval = true;
  }
}

// @TODO:
// - if you require this file before config file was loaded,
// - then this file is cached and you have no chance to connect to the db anymore
// - bring dynamic into this file (db.connect())

/**
 * Build knex's config from Ghost's `database` config.
 *
 * Derives a new object rather than writing into what it was handed: that object
 * is config's own, and nconf's merge shares nested subtrees by reference, so the
 * old in-place version leaked `connection.timezone`, `connection.charset` and
 * `connection.decimalNumbers` into every later reader of `database`.
 */
export function configure(dbConfig: DatabaseConfig): Knex.Config {
  let client = dbConfig.client;
  const derived: DatabaseConfig = {
    ...dbConfig,
    connection: { ...dbConfig.connection },
  };
  const connection = derived.connection as Record<string, unknown>;

  // Alias sqlite3 to better-sqlite3 for backwards compatibility
  // This allows self-hosters and developers to continue using 'sqlite3' in their config
  if (client === 'sqlite3') {
    logging.info('Detected sqlite3 config, using better-sqlite3 as drop-in replacement');
    client = 'better-sqlite3';
    derived.client = 'better-sqlite3';
  }

  if (client === 'better-sqlite3') {
    // Backwards compatibility with old knex behaviour
    derived.useNullAsDefault = Object.hasOwn(dbConfig, 'useNullAsDefault')
      ? dbConfig.useNullAsDefault
      : true;

    // Enables foreign key checks and delete on cascade
    // better-sqlite3 uses synchronous .pragma() method instead of async .run()
    derived.pool = {
      afterCreate(conn: { pragma(command: string): void }, cb: (err: null, conn: unknown) => void) {
        // better-sqlite3 exposes .pragma() method for setting PRAGMA commands
        conn.pragma('foreign_keys = ON');

        // These two are meant to improve performance at the cost of reliability
        // Should be safe for tests. We add them here and leave them on
        if (config.get('env').startsWith('testing')) {
          conn.pragma('synchronous = OFF');
          conn.pragma('journal_mode = TRUNCATE');
        }

        cb(null, conn);
      },
    };

    // In the default SQLite test config we set the path to /tmp/ghost-test.db,
    // but this won't work on Windows, so we need to replace the /tmp bit with
    // the Windows temp folder
    const filename = connection.filename;
    if (process.platform === 'win32' && typeof filename === 'string' && filename.match(/^\/tmp/)) {
      connection.filename = filename.replace(/^\/tmp/, os.tmpdir());
      logging.info(`Ghost DB path: ${connection.filename}`);
    }

    betterSqlitePatches.applyBetterSqlite3Patches();
  }

  if (client === 'mysql2') {
    connection.timezone = 'Z';
    connection.charset = 'utf8mb4';
    connection.decimalNumbers = true;

    applyPublicKeyRetrievalDefault(connection);

    if (process.env.REQUIRE_INFILE_STREAM) {
      if (process.env.NODE_ENV === 'development' || process.env.ALLOW_INFILE_STREAM) {
        connection.infileStreamFactory = (path: string) => fs.createReadStream(path);
      } else {
        throw new errors.InternalServerError({
          message:
            'MySQL infile streaming is required to run the current process, but is not allowed. Run the script in development mode or set ALLOW_INFILE_STREAM=1.',
        });
      }
    }
  }

  return derived as Knex.Config;
}
