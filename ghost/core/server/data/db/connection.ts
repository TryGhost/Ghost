import knex, { type Knex } from 'knex';
import config from '../../../shared/config';
import { configure, type DatabaseConfig } from './configure-knex';

// @TODO:
// - if you require this file before config file was loaded,
// - then this file is cached and you have no chance to connect to the db anymore
// - bring dynamic into this file (db.connect())

const dbConfig = config.get('database') as DatabaseConfig | undefined;
const knexInstance: Knex | undefined = dbConfig?.client ? knex(configure(dbConfig)) : undefined;

if (dbConfig?.client === 'mysql2' && knexInstance) {
  // TLS failures can have neither mysql2 stack frames nor an errno. Keep the
  // driver code before the shared error handler replaces it with UNEXPECTED_ERROR.
  // Wrap acquisition rather than the pool: settings initialization rebuilds it.
  const client: Knex.Client = knexInstance.client;
  const acquireRawConnection = client.acquireRawConnection;
  client.acquireRawConnection = async function () {
    try {
      return await acquireRawConnection.call(this);
    } catch (error) {
      if (error instanceof Error && 'code' in error && typeof error.code === 'string') {
        Object.assign(error, { sqlErrorCode: error.code });
      }
      throw error;
    }
  };
}

// NOTE: this file must contain no export other than the `export =` below - see
// the same note in shared/config/index.ts.

// @ts-expect-error ignore erasableSyntaxOnly here: js files require() this
// module and read the knex instance straight off module.exports.
export = knexInstance;
