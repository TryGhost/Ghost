import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const testUtils = require('../../utils');
const db = require('../../../core/server/data/db');

const VERSIONS = path.join(__dirname, '../../../core/server/data/migrations/versions');
const SLUG = 'add-explore-signing-key-settings';
const KEYS = [
  'explore_public_key',
  'explore_private_key',
  'explore_next_private_key',
  'explore_previous_public_key',
];

const [file] = fs
  .readdirSync(VERSIONS)
  .flatMap((version) =>
    fs.readdirSync(path.join(VERSIONS, version)).map((name) => path.join(VERSIONS, version, name)),
  )
  .filter((candidate) => candidate.endsWith(`-${SLUG}.ts`));
const migration = require(file).default;

const run = (step: 'up' | 'down') =>
  db.knex.transaction((transacting: unknown) => migration[step]({ transacting }));

type Row = { key: string; value: string | null; group: string; type: string };

const settings = async (): Promise<Map<string, Row>> =>
  new Map(
    (
      await db
        .knex('settings')
        .whereIn('key', [...KEYS, 'ghost_private_key', 'members_private_key'])
        .select('key', 'value', 'group', 'type')
    ).map((row: Row) => [row.key, row]),
  );

describe('Migrations: explore signing key settings', function () {
  beforeAll(async function () {
    assert.ok(file, `finds the ${SLUG} migration`);
    await testUtils.teardownDb();
    await testUtils.setup()();
  });

  // Each test starts from a site upgraded from a version without the explore key
  beforeEach(async function () {
    await run('down');
  });

  afterAll(async function () {
    await run('up');
  });

  it('gives an existing site its own 2048-bit explore keypair and empty rotation rows', async function () {
    assert.deepEqual(
      [...(await settings()).keys()].filter((key) => KEYS.includes(key)),
      [],
    );

    await run('up');

    const rows = await settings();
    for (const key of KEYS) {
      assert.equal(rows.get(key)?.group, 'core', key);
      assert.equal(rows.get(key)?.type, 'string', key);
    }
    const privateKey = rows.get('explore_private_key')?.value;
    assert.ok(privateKey);
    assert.match(privateKey, /^-----BEGIN RSA PRIVATE KEY-----\n/);
    assert.equal(crypto.createPrivateKey(privateKey).asymmetricKeyDetails?.modulusLength, 2048);
    assert.equal(
      crypto.createPublicKey(privateKey).export({ type: 'pkcs1', format: 'pem' }),
      rows.get('explore_public_key')?.value,
    );
    assert.notEqual(privateKey, rows.get('ghost_private_key')?.value);
    assert.notEqual(privateKey, rows.get('members_private_key')?.value);
    assert.equal(rows.get('explore_next_private_key')?.value, null);
    assert.equal(rows.get('explore_previous_public_key')?.value, null);
  });

  it('keeps the existing key when it runs again', async function () {
    await run('up');
    const first = await settings();

    await run('up');

    assert.deepEqual(await settings(), first);
  });
});
