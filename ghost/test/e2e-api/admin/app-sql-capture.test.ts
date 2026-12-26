import { writeFileSync } from 'node:fs';
import schema from '../../../core/server/data/schema/schema';
import {
  APP_PERMISSION_KEYS,
  appTokens,
  captureStatements,
  includesFor,
  LISTED_ROUTES,
  OUT_OF_TEST,
  firstListedBy,
  readRequestFor,
  readsFor,
  readsIn,
  removeAppTokens,
  scopesFor,
  type TableName,
} from '../../utils/app-reads';
import { agentProvider, fixtureManager } from '../../utils/e2e-framework';

const models = require('../../../core/server/models');
const configUtils = require('../../utils/config-utils');

const isBetterAuth = configUtils.config.get('auth:engine') === 'better-auth';

type Agent = Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>> & {
  [method: string]: any;
};

// The report is for reading, not a check, so it runs only when asked for a file to write
const REPORT = process.env.APP_SQL_REPORT;

const columnsOf = (table: string) =>
  Object.keys((schema as Record<string, object>)[table] ?? {}).filter(
    (key) => !key.startsWith('@@'),
  );

// Reports, without failing, what Ghost reads from the database to answer an app: each table a
// request reads, whether it selects every column, and which of the columns it selects the app's
// scopes hide. It measures how much is fetched and then stripped.
describe.skipIf(!isBetterAuth || !REPORT)('What Ghost reads to answer an app', function () {
  let agent: Agent;
  const knex = () => models.Base.knex;
  const tokenFor = appTokens(knex, () => fixtureManager.get('users', 0).id);
  const firstListed = firstListedBy(async (listPath) =>
    agent.get(listPath).header('Authorization', await tokenFor([...APP_PERMISSION_KEYS])),
  );

  beforeAll(async function () {
    agent = (await agentProvider.getAdminAPIAgent()) as Agent;
    await fixtureManager.init(
      'users',
      'posts',
      'newsletters',
      'members',
      'members:emails',
      'redirects',
      'clicks',
      'feedback',
    );
  });

  afterAll(async function () {
    await removeAppTokens(knex());
  });

  it('reports the columns each route reads and the app never receives', async function () {
    const sections: string[] = [
      '# What Ghost reads to answer an app',
      '',
      'Per route and scope set, with every include. "Hidden" lists the selected columns the scopes keep from the app. `*` marks a wildcard select. Tables Ghost reads to authorise the request are left out.',
    ];
    const totals = { requests: 0, statements: 0, wildcards: 0, hidden: 0 };
    for (const { scope, route } of LISTED_ROUTES) {
      const request = await readRequestFor(knex(), route, firstListed);
      if (!request) {
        continue;
      }
      const needed = scopesFor(scope, route);
      for (const scopes of [needed, [...new Set([...needed, ...APP_PERMISSION_KEYS])]]) {
        const include = includesFor(route);
        const url = include.length ? `${request.path}?include=${include}` : request.path;
        const token = await tokenFor(scopes);
        let status = 0;
        const statements = await captureStatements(knex(), async () => {
          let call = agent[request.method](url).header('Authorization', token);
          if (request.body) {
            call = call.body(request.body);
          }
          status = (await call).statusCode;
        });
        const { canRead } = readsFor(scopes);
        const byTable = new Map<
          string,
          { wildcard: boolean; columns: Set<string>; statements: number }
        >();
        for (const sql of statements) {
          const { tables, selected, wildcards } = readsIn(sql);
          for (const table of tables) {
            if (OUT_OF_TEST.has(table) || !(table in schema)) {
              continue;
            }
            const entry = byTable.get(table) ?? {
              wildcard: false,
              columns: new Set(),
              statements: 0,
            };
            entry.statements += 1;
            if (wildcards.has(table)) {
              entry.wildcard = true;
              columnsOf(table).forEach((column) => entry.columns.add(column));
            }
            selected.get(table)?.forEach((column) => entry.columns.add(column));
            byTable.set(table, entry);
          }
        }
        totals.requests += 1;
        totals.statements += statements.length;
        const rows = [...byTable]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([table, entry]) => {
            const hidden = [...entry.columns].filter(
              (column) =>
                !canRead(table as TableName, column) && column !== 'id' && !column.endsWith('_id'),
            );
            totals.wildcards += entry.wildcard ? 1 : 0;
            totals.hidden += hidden.length;
            return `| ${table} | ${entry.statements} | ${entry.wildcard ? '`*`' : entry.columns.size} | ${hidden.length ? hidden.join(', ') : '–'} |`;
          });
        sections.push(
          '',
          `## ${route} — ${scopes.length > 3 ? 'every app scope' : scopes.join(' ') || 'no scope'}`,
          '',
          `Status ${status}, ${statements.length} statements.`,
          '',
          '| Table | Statements | Columns | Hidden |',
          '| --- | --- | --- | --- |',
          ...rows,
        );
      }
    }
    sections.splice(
      3,
      0,
      '',
      `${totals.requests} requests ran ${totals.statements} statements, with ${totals.wildcards} wildcard reads and ${totals.hidden} hidden columns selected.`,
    );
    writeFileSync(REPORT as string, `${sections.join('\n')}\n`);
    // eslint-disable-next-line no-console -- the report is what this test is for
    console.log(`SQL capture report: ${REPORT}\n${sections[4]}`);
  }, 30_000);
});
