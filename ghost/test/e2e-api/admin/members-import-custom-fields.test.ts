import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { transactionsWaitingOn } from '../../utils/lock-waits';
import { mockSystemTime } from '../../utils/clock-utils';

const supertest = require('supertest');
const DatabaseInfo = require('@tryghost/database-info');
const localUtils = require('./utils');
const config = require('../../../core/shared/config');
const { knex } = require('../../../core/server/data/db');
const models = require('../../../core/server/models');
const { mockManager, hostLimits } = require('../../utils/e2e-framework');

// The importer reading custom field values back out of a members CSV, exercised at the
// API boundary. Its sibling members-exporter-custom-fields covers the write direction;
// together they are the round trip. The mapping (a column named for a field, or mapped
// onto one) and the validation (a value failing its field type fails its row) are the
// two behaviours proven here; the end-to-end export -> import loop lives in
// members-export-import.
describe('Members import — custom fields', function () {
  let request: {
    post: (_url: string) => any;
    get: (_url: string) => any;
    put: (_url: string) => any;
  };

  // The key is minted server-side from the name, so callers read it off the result.
  async function createField(name: string, type: string, settings?: unknown): Promise<string> {
    const res = await (
      request.post(localUtils.API.getApiQuery('members/metafields/custom/')) as any
    )
      .set('Origin', config.get('url'))
      .send({ members_metafields: [{ name, type, settings }] })
      .expect(201);
    return res.body.members_metafields[0].key;
  }

  const TOPICS = { options: ['Film, TV', 'Cooking', 'Travel'], multiple: true };

  // Upload a CSV built inline. `mapping` is the header -> target map the mapping step
  // sends; omitted, the importer reads each column under its own name (which is how an
  // exported file, whose headers already are the field targets, re-imports untouched).
  async function importCSV(csv: string, mapping?: Record<string, string>): Promise<any> {
    const csvPath = path.join(
      os.tmpdir(),
      `members-import-cf-${Date.now()}-${Math.random().toString(16).slice(2)}.csv`,
    );
    fs.writeFileSync(csvPath, csv);
    try {
      let req = (request.post(localUtils.API.getApiQuery('members/upload/')) as any).set(
        'Origin',
        config.get('url'),
      );
      for (const [header, target] of Object.entries(mapping ?? {})) {
        req = req.field(`mapping[${header}]`, target);
      }
      return await req.attach('membersfile', csvPath).expect('Content-Type', /json/);
    } finally {
      fs.unlinkSync(csvPath);
    }
  }

  const findMember = async (email: string): Promise<any> => {
    const res = await (
      request.get(
        localUtils.API.getApiQuery(
          `members/?search=${encodeURIComponent(email)}&include=metafields`,
        ),
      ) as any
    )
      .set('Origin', config.get('url'))
      .expect(200);
    return res.body.members.find((m: { email: string }) => m.email === email);
  };

  // The rows behind a member's values, which is the only place the storage model is
  // visible: the API hands back an assembled value either way.
  const storedRows = async (
    email: string,
  ): Promise<Array<{ path: string; value_text: string }>> => {
    const member = await findMember(email);
    return models.Base.knex('members_metafield_values')
      .where('member_id', member.id)
      .orderBy('path')
      .select('path', 'value_text');
  };

  beforeAll(async function () {
    await localUtils.startGhost();
    request = supertest.agent(config.get('url'));
    await localUtils.doAuth(request, 'newsletters', 'members:newsletters');
  });

  beforeEach(function () {
    mockManager.mockMail();
  });

  afterEach(async function () {
    mockManager.restore();
    await models.Base.knex('members_metafield_values').del();
    await models.Base.knex('members_metafield_change_events').del();
    await models.Base.knex('members_metafields').del();
    // Every test file in this suite runs against one shared database, so a member left behind
    // here changes counts and listings that later files assert on. The imported members have
    // to go, not just their field values.
    await models.Base.knex('members').del();
    // Every import labels its members for the minute it started. A test that runs in the same
    // minute as an earlier one would otherwise find that label already there, and pass or fail
    // depending on where the clock fell.
    await models.Base.knex('labels').del();
    await models.Base.knex('actions')
      .whereIn('resource_type', ['member', 'member_custom_field'])
      .del();
  });

  // An exported file re-imports with no mapping: its header is already the field target.
  it('reads a namespaced column onto a member with no mapping', async function () {
    const key = await createField('Nickname', 'short_text');
    const email = 'cf-auto@example.com';

    const res = await importCSV(`email,metafields.custom.${key}\n${email},Bex\n`);
    assert.equal(res.status, 201);
    assert.equal(res.body.meta.stats.imported, 1);

    const member = await findMember(email);
    assert.equal(member.metafields?.custom?.[key], 'Bex');
  });

  // A blank cell must not wipe an existing value: it means "no data for this row", the
  // same way a blank name or note column leaves the member's field untouched.
  it('leaves an existing value untouched when its column is blank on re-import', async function () {
    const key = await createField('Nickname', 'short_text');
    const email = 'cf-blank-keeps@example.com';

    await importCSV(`email,metafields.custom.${key}\n${email},Bex\n`);
    assert.equal((await findMember(email)).metafields?.custom?.[key], 'Bex');

    const res = await importCSV(`email,metafields.custom.${key}\n${email},\n`);
    assert.equal(res.status, 201);
    assert.equal(res.body.meta.stats.imported, 1);

    assert.equal(
      (await findMember(email)).metafields?.custom?.[key],
      'Bex',
      'the blank cell did not clear the value',
    );
  });

  it('maps an arbitrary header onto a custom field', async function () {
    const key = await createField('Nickname', 'short_text');
    const email = 'cf-mapped@example.com';

    const res = await importCSV(`Email Address,Preferred Name\n${email},Bex\n`, {
      'Email Address': 'email',
      'Preferred Name': `metafields.custom.${key}`,
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.meta.stats.imported, 1);

    const member = await findMember(email);
    assert.equal(member.metafields?.custom?.[key], 'Bex');
  });

  it('imports nothing from a namespaced column the mapping empties', async function () {
    const key = await createField('Nickname', 'short_text');
    const email = 'cf-deselected@example.com';

    const res = await importCSV(`email,metafields.custom.${key}\n${email},Bex\n`, {
      email: 'email',
      [`metafields.custom.${key}`]: '',
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.meta.stats.imported, 1, 'the member still imports, without that column');

    const member = await findMember(email);
    assert.equal(member.metafields?.custom?.[key], undefined);
    assert.deepEqual(await storedRows(email), [], 'nothing was written for the emptied column');
  });

  // The same column mapped and then emptied, so the emptying is what changes the outcome
  // rather than the column never having had anywhere to go.
  it('stops importing a column once the mapping empties it', async function () {
    const key = await createField('Nickname', 'short_text');
    const email = 'cf-deselected-mapped@example.com';
    const csv = `Email Address,Preferred Name\n${email},Bex\n`;

    await importCSV(csv, {
      'Email Address': 'email',
      'Preferred Name': `metafields.custom.${key}`,
    });
    assert.equal(
      (await findMember(email)).metafields?.custom?.[key],
      'Bex',
      'the column imports while it is mapped',
    );

    const res = await importCSV(`Email Address,Preferred Name\n${email},Changed\n`, {
      'Email Address': 'email',
      'Preferred Name': '',
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.meta.stats.imported, 1);

    assert.equal(
      (await findMember(email)).metafields?.custom?.[key],
      'Bex',
      'and stops once it is emptied',
    );
  });

  it('reads an address from its part columns', async function () {
    const key = await createField('Shipping Address', 'address');
    const email = 'cf-address@example.com';

    const csv = [
      `email,metafields.custom.${key}.line1,metafields.custom.${key}.city,metafields.custom.${key}.postal_code,metafields.custom.${key}.country`,
      `${email},1 High Street,London,E1 6AN,GB`,
      '',
    ].join('\n');

    const res = await importCSV(csv);
    assert.equal(res.status, 201);
    assert.equal(res.body.meta.stats.imported, 1);

    const member = await findMember(email);
    assert.deepEqual(member.metafields?.custom?.[key], {
      line1: '1 High Street',
      city: 'London',
      postal_code: 'E1 6AN',
      country: 'GB',
    });
  });

  // No part is required, so a spreadsheet carrying only part of an address
  // imports the part it has instead of failing the row.
  it('imports a row whose address fills only some parts', async function () {
    const key = await createField('Shipping Address', 'address');
    const email = 'cf-partial-address@example.com';

    const res = await importCSV(`email,metafields.custom.${key}.city\n${email},London\n`);
    assert.equal(res.status, 201);
    assert.equal(res.body.meta.stats.imported, 1);

    const member = await findMember(email);
    assert.deepEqual(member.metafields?.custom?.[key], { city: 'London' });
  });

  // The blank-cell rule above, for parts: each part is read like a field of its own, so a
  // row writes the parts it fills and leaves the rest alone. Without this a file naming
  // one column would replace the whole address, clearing five it never mentioned.
  it('leaves the rest of a stored address alone when a file names only some of its columns', async function () {
    const key = await createField('Shipping Address', 'address');
    const email = 'cf-address-merge@example.com';
    const columns = ['line1', 'city', 'postal_code', 'country']
      .map((sub) => `metafields.custom.${key}.${sub}`)
      .join(',');

    await importCSV(`email,${columns}\n${email},1 High Street,London,E1 6AN,GB\n`);
    assert.deepEqual((await findMember(email)).metafields?.custom?.[key], {
      line1: '1 High Street',
      city: 'London',
      postal_code: 'E1 6AN',
      country: 'GB',
    });

    const res = await importCSV(`email,metafields.custom.${key}.line1\n${email},2 Low Street\n`);
    assert.equal(res.status, 201);
    assert.equal(res.body.meta.stats.imported, 1);

    assert.deepEqual(
      (await findMember(email)).metafields?.custom?.[key],
      { line1: '2 Low Street', city: 'London', postal_code: 'E1 6AN', country: 'GB' },
      'the columns the file did not carry kept their stored values',
    );
  });

  // The case worth pinning, because it surprises people: emptying a cell does not clear
  // the stored part. A part is read like a field of its own, and a blank cell reads as "no data for
  // this row" there exactly as it does for a blank `name` column. No field, core or
  // custom, can be cleared through an import.
  it('keeps a stored part when its column is present but blank', async function () {
    const key = await createField('Shipping Address', 'address');
    const email = 'cf-address-blank-cell@example.com';
    const columns = ['line1', 'city', 'postal_code', 'country']
      .map((sub) => `metafields.custom.${key}.${sub}`)
      .join(',');

    await importCSV(`email,${columns}\n${email},1 High Street,London,E1 6AN,GB\n`);

    // The member moves somewhere with no postal code, so the publisher empties that
    // cell and re-imports.
    const res = await importCSV(
      `email,${columns}\n${email},"Flat 3, 8 Wan Chai Road",Hong Kong,,HK\n`,
    );
    assert.equal(res.status, 201);
    assert.equal(res.body.meta.stats.imported, 1);

    assert.deepEqual(
      (await findMember(email)).metafields?.custom?.[key],
      { line1: 'Flat 3, 8 Wan Chai Road', city: 'Hong Kong', postal_code: 'E1 6AN', country: 'HK' },
      'the blanked cell left the stored postal code alone',
    );
  });

  // Where messy country codes actually come from: a spreadsheet exported from something
  // else, where the column was typed by hand over several years.
  it('normalises the case of an imported country code', async function () {
    const key = await createField('Shipping Address', 'address');
    const email = 'cf-country-case@example.com';

    const res = await importCSV(`email,metafields.custom.${key}.country\n${email},gb\n`);
    assert.equal(res.status, 201);
    assert.equal(res.body.meta.stats.imported, 1);

    assert.deepEqual((await findMember(email)).metafields?.custom?.[key], { country: 'GB' });
  });

  // A stray space is not data. Read as a value it would make this address all-whitespace,
  // fail its "at least one part" rule, and take the member's name and email down with it.
  it('reads a whitespace-only address cell as blank rather than failing the row', async function () {
    const key = await createField('Shipping Address', 'address');
    const email = 'cf-address-space@example.com';

    const res = await importCSV(`email,metafields.custom.${key}.city\n${email},"   "\n`);
    assert.equal(res.status, 201);
    assert.equal(res.body.meta.stats.imported, 1);

    const member = await findMember(email);
    assert.equal(member.metafields?.custom?.[key], undefined, 'the whitespace cell set no address');
  });

  // The parts of an address are rows, so an import that names one column touches one
  // row and leaves its siblings where they are. Asserting the rows rather than the
  // assembled value is what pins the storage itself: read back through the API these
  // two cases look identical.
  it('writes one row per part, and touches only the parts a file names', async function () {
    const key = await createField('Shipping Address', 'address');
    const email = 'cf-value-rows@example.com';
    const columns = ['line1', 'city', 'country']
      .map((sub) => `metafields.custom.${key}.${sub}`)
      .join(',');

    await importCSV(`email,${columns}\n${email},1 High Street,London,GB\n`);
    assert.deepEqual(await storedRows(email), [
      { path: 'city', value_text: 'London' },
      { path: 'country', value_text: 'GB' },
      { path: 'line1', value_text: '1 High Street' },
    ]);

    await importCSV(`email,metafields.custom.${key}.city\n${email},Bristol\n`);
    assert.deepEqual(
      await storedRows(email),
      [
        { path: 'city', value_text: 'Bristol' },
        { path: 'country', value_text: 'GB' },
        { path: 'line1', value_text: '1 High Street' },
      ],
      'only the named part moved',
    );
  });

  // A composite can still be invalid, and when it is the whole row fails like any other.
  it('fails a row whose address has a malformed part', async function () {
    const key = await createField('Shipping Address', 'address');
    const email = 'cf-bad-address@example.com';

    const res = await importCSV(`email,metafields.custom.${key}.country\n${email},IRL\n`);
    assert.equal(res.status, 201);
    assert.equal(res.body.meta.stats.imported, 0);
    assert.equal(res.body.meta.stats.invalid.length, 1);
    // Read next to a spreadsheet, so it names the column down to the part.
    assert.equal(
      res.body.meta.stats.invalid[0].error,
      `metafields.custom.${key}.country: Enter a 2-letter country code, like US.`,
    );

    assert.equal(await findMember(email), undefined, 'the failed row created no member');
  });

  // A reason carries the punctuation of the copy it quotes; this one has a comma in it.
  it("carries a row's reasons as a list, so punctuation inside one cannot split it", async function () {
    const key = await createField('Shipping Address', 'address');
    const email = 'cf-reason-list@example.com';

    const res = await importCSV(`email,metafields.custom.${key}.country\n${email},IRL\n`);
    assert.equal(res.status, 201);
    assert.equal(res.body.meta.stats.invalid.length, 1);

    const reason = `metafields.custom.${key}.country: Enter a 2-letter country code, like US.`;
    assert.deepEqual(res.body.meta.stats.invalid[0].errors, [reason]);
    assert.equal(res.body.meta.stats.invalid[0].error, reason);
  });

  it('fails a row whose value is too long for its field type', async function () {
    const key = await createField('Nickname', 'short_text');
    const email = 'cf-too-long@example.com';

    const res = await importCSV(`email,metafields.custom.${key}\n${email},${'x'.repeat(256)}\n`);
    assert.equal(res.status, 201);
    assert.equal(res.body.meta.stats.imported, 0);
    assert.equal(res.body.meta.stats.invalid.length, 1);
    assert.equal(
      res.body.meta.stats.invalid[0].error,
      `metafields.custom.${key}: Use 255 characters or fewer.`,
    );

    assert.equal(await findMember(email), undefined);
  });

  describe('list fields', function () {
    it("reads a list's options from one cell, split where the export separates them", async function () {
      const key = await createField('Topics', 'list', TOPICS);

      const res = await importCSV(
        [
          `email,metafields.custom.${key}`,
          'cf-list-spaced@example.com,"Film, TV | Travel"',
          'cf-list-typed@example.com,Cooking|Travel',
        ].join('\n'),
      );
      assert.equal(res.body.meta.stats.imported, 2);

      assert.deepEqual((await findMember('cf-list-spaced@example.com')).metafields.custom[key], [
        'Film, TV',
        'Travel',
      ]);
      assert.deepEqual((await findMember('cf-list-typed@example.com')).metafields.custom[key], [
        'Cooking',
        'Travel',
      ]);
    });

    it('replaces the options a member held with the ones the file names', async function () {
      const key = await createField('Topics', 'list', TOPICS);
      const email = 'cf-list-replaced@example.com';
      await importCSV(`email,metafields.custom.${key}\n${email},Cooking | Travel\n`);

      const res = await importCSV(`email,metafields.custom.${key}\n${email},Travel\n`);
      assert.equal(res.body.meta.stats.invalid.length, 0);

      assert.deepEqual((await findMember(email)).metafields.custom[key], ['Travel']);
    });

    it('fails a row naming an option the field does not offer', async function () {
      const key = await createField('Topics', 'list', TOPICS);
      const email = 'cf-list-unknown@example.com';

      const res = await importCSV(`email,metafields.custom.${key}\n${email},Cooking | Gardening\n`);
      assert.equal(res.body.meta.stats.imported, 0);
      assert.equal(
        res.body.meta.stats.invalid[0].error,
        `metafields.custom.${key}: Choose from the options this field offers.`,
      );
      assert.equal(await findMember(email), undefined);
    });

    it('fails a row naming several options for a field that takes one', async function () {
      const key = await createField('Topics', 'list', { ...TOPICS, multiple: false });
      const email = 'cf-list-several@example.com';

      const res = await importCSV(`email,metafields.custom.${key}\n${email},Cooking | Travel\n`);
      assert.equal(
        res.body.meta.stats.invalid[0].error,
        `metafields.custom.${key}: Choose one option.`,
      );
    });
  });

  // These run on MySQL only, as SQLite only runs one write at a time.
  describe.runIf(DatabaseInfo.isMySQL(knex))('alongside other writes', function () {
    // Stops the clock at a minute no earlier import in this database started in: a minute of its
    // own in 2000, one later on each call. Two imports started together both insert the label for
    // their minute. The cleanup deletes the labels of earlier imports, but InnoDB keeps a deleted
    // name in the unique index until it purges the row. Two inserts of a name still there each
    // lock the gap next to it while checking for a duplicate, then each waits to insert into the
    // gap the other locked, and MySQL fails one import with a deadlock. Purge keeps up on an idle
    // server but falls behind on CI, where many test files share one MySQL server.
    let minutesUsed = 0;
    const stopClockAtUnusedMinute = () => {
      minutesUsed += 1;
      return mockSystemTime(Date.UTC(2000, 0, 1, 0, minutesUsed));
    };

    // An import row has to see the custom field values an Admin edit to the same member saved
    // just before it. Otherwise the row replaces only the values it saw, and leaves behind any
    // the edit added.
    describe('while an Admin edit saves', function () {
      it('replaces the options the edit saved', async function () {
        const key = await createField('Topics', 'list', TOPICS);
        const email = 'cf-list-edit-race@example.com';
        await importCSV(`email,metafields.custom.${key}\n${email},Travel\n`);
        const member = await findMember(email);

        // A locking read of every row of the activity feed blocks every insert into it. The edit
        // writes its values and then its feed entry, so it stops there, still holding the member.
        const gate = await models.Base.knex.transaction();
        let edit: Promise<any> | undefined;
        let imported: Promise<any> | undefined;
        try {
          await gate('members_metafield_change_events').forUpdate();
          edit = (request.put(localUtils.API.getApiQuery(`members/${member.id}/`)) as any)
            .set('Origin', config.get('url'))
            .send({ members: [{ metafields: { custom: { [key]: ['Travel', 'Cooking'] } } }] })
            .then((response: any) => response);
          await vi.waitFor(
            async () =>
              assert.equal(await transactionsWaitingOn(knex, 'members_metafield_change_events'), 1),
            { timeout: 5000 },
          );

          imported = importCSV(`email,metafields.custom.${key}\n${email},"Film, TV"\n`);
          await vi.waitFor(
            async () => assert.equal(await transactionsWaitingOn(knex, 'members'), 1),
            {
              timeout: 5000,
            },
          );
          await gate.commit();
          assert.equal((await edit).status, 200);
          assert.equal((await imported).body.meta.stats.imported, 1);
        } finally {
          if (!gate.isCompleted()) {
            await gate.rollback();
          }
          // Waited for however the test ends, so neither request is still writing when the next
          // test starts.
          await Promise.allSettled([edit, imported]);
        }

        assert.deepEqual((await findMember(email)).metafields.custom[key], ['Film, TV']);
      });
    });

    // Each row locks the member that has its email before it reads anything, but a new email has
    // no member to lock. Two imports adding members at once must not hold each other up.
    describe('while another import adds members', function () {
      it('imports the members of both', async function () {
        // Both emails sort after every other member's, so nothing sits between them in the
        // index of emails.
        const emails = ['zz-import-race-a@example.com', 'zz-import-race-b@example.com'];

        // A locking read of every member blocks every insert of a new one, so each import stops
        // just before it adds its member, once it has looked for one with its email.
        const gate = await models.Base.knex.transaction();
        // Both imports insert the label for the minute they start in, at the same time.
        const clock = stopClockAtUnusedMinute();
        let imports: Array<Promise<any>> = [];
        try {
          await gate('members').forUpdate();
          imports = emails.map((email) => importCSV(`email\n${email}\n`));
          await vi.waitFor(
            async () => assert.equal(await transactionsWaitingOn(knex, 'members'), 2),
            {
              timeout: 5000,
            },
          );
          await gate.commit();
          for (const res of await Promise.all(imports)) {
            assert.equal(
              res.body.meta.stats.imported,
              1,
              JSON.stringify(res.body.meta.stats.invalid),
            );
          }
        } finally {
          clock.restore();
          if (!gate.isCompleted()) {
            await gate.rollback();
          }
          await Promise.allSettled(imports);
        }

        for (const email of emails) {
          assert.notEqual(await findMember(email), undefined);
        }
      });
    });

    // Two imports that start in the same minute label their members with the same label, which
    // neither finds when it starts: the file's cleanup deletes every label after each test.
    describe('while another import starts in the same minute', function () {
      it('imports the members of both under the one label', async function () {
        const emails = ['import-label-race-a@example.com', 'import-label-race-b@example.com'];

        // A locking read of every label blocks every insert of a new one, so each import stops
        // just before it adds the label, once it has looked for the label and not found it.
        const gate = await models.Base.knex.transaction();
        // The clock stops, so both imports start in the same minute.
        const clock = stopClockAtUnusedMinute();
        let imports: Array<Promise<any>> = [];
        const labelSlugs: string[] = [];
        try {
          await gate('labels').forUpdate();
          imports = emails.map((email) => importCSV(`email\n${email}\n`));
          await vi.waitFor(
            async () => assert.equal(await transactionsWaitingOn(knex, 'labels'), 2),
            { timeout: 5000 },
          );
          await gate.commit();
          for (const res of await Promise.all(imports)) {
            assert.equal(
              res.body.meta.stats.imported,
              1,
              JSON.stringify(res.body.meta.stats.invalid),
            );
            labelSlugs.push(res.body.meta.import_label.slug);
          }
        } finally {
          clock.restore();
          if (!gate.isCompleted()) {
            await gate.rollback();
          }
          await Promise.allSettled(imports);
        }

        const [label, otherLabel] = labelSlugs;
        assert.equal(otherLabel, label);
        for (const email of emails) {
          const member = await findMember(email);
          assert.deepEqual(
            member.labels.map((memberLabel: { slug: string }) => memberLabel.slug),
            [label],
          );
        }
      });
    });
  });

  // An unrecognised column is dropped, not an error, so the member still imports.
  it('drops a namespaced column that names no active field', async function () {
    await createField('Nickname', 'short_text');
    const email = 'cf-unknown-col@example.com';

    const res = await importCSV(`email,metafields.custom.does_not_exist\n${email},anything\n`);
    assert.equal(res.status, 201);
    assert.equal(res.body.meta.stats.imported, 1);
    assert.equal(res.body.meta.stats.invalid.length, 0);

    assert.notEqual(await findMember(email), undefined);
  });

  // While the host switches custom fields off, every field reads as archived, so a file
  // naming one imports its members and drops the column, the way it does for an archived field.
  describe('while the host switches custom fields off', function () {
    afterEach(async function () {
      await hostLimits.restoreHostLimits();
    });

    it('imports the members and writes nothing into any field', async function () {
      const key = await createField('Nickname', 'short_text');
      const email = 'cf-switched-off@example.com';
      await hostLimits.setHostLimits({ limitCustomFields: { disabled: true } });

      const res = await importCSV(`email,metafields.custom.${key}\n${email},Bex\n`);
      assert.equal(res.status, 201);
      assert.equal(res.body.meta.stats.imported, 1);
      assert.equal(res.body.meta.stats.invalid.length, 0);

      await hostLimits.restoreHostLimits();
      const member = await findMember(email);
      assert.equal(member.metafields?.custom?.[key], undefined);
    });
  });

  it('ignores custom field columns on a site that defines none', async function () {
    const email = 'cf-no-fields@example.com';

    const res = await importCSV(`email,metafields.custom.nickname\n${email},Bex\n`);
    assert.equal(res.status, 201);
    assert.equal(res.body.meta.stats.imported, 1);
    assert.equal(res.body.meta.stats.invalid.length, 0);

    const member = await findMember(email);
    const values = await models.Base.knex('members_metafield_values').where('member_id', member.id);
    assert.equal(values.length, 0, 'no value written for a column naming no defined field');
  });

  // The export guards a leading =/+/-/@ with an apostrophe; the import strips it, so the
  // value doesn't gain an apostrophe each round trip.
  it('strips the export formula guard from a value', async function () {
    const key = await createField('Nickname', 'short_text');
    const email = 'cf-formula@example.com';

    const res = await importCSV(`email,metafields.custom.${key}\n${email},'=SUM(A1:A9)\n`);
    assert.equal(res.status, 201);
    assert.equal(res.body.meta.stats.imported, 1);

    const member = await findMember(email);
    assert.equal(member.metafields?.custom?.[key], '=SUM(A1:A9)');
  });

  // Recorded at the moment of the write because it cannot be reconstructed afterwards.
  // Asserted per row, since that is the granularity a write touches.
  it("puts one entry on each imported member's activity feed", async function () {
    const key = await createField('Shipping Address', 'address');
    const email = 'cf-import-activity@example.com';
    const columns = ['line1', 'city'].map((sub) => `metafields.custom.${key}.${sub}`).join(',');

    await importCSV(`email,${columns}\n${email},1 High Street,London\n`);

    const member = await findMember(email);
    const filter = encodeURIComponent(`data.member_id:'${member.id}'+type:metafield_change_event`);
    const res = await (
      request.get(localUtils.API.getApiQuery(`members/events/?filter=${filter}`)) as any
    )
      .set('Origin', config.get('url'))
      .expect(200);

    // One entry for the row, naming the field once however many of its parts it filled.
    assert.equal(res.body.events.length, 1);
    const [event] = res.body.events;
    assert.equal(event.data.source, 'import');
    assert.equal(event.data.written_by_type, 'import');
    assert.deepEqual(event.data.metafields, [
      { namespace: 'custom', key, name: 'Shipping Address' },
    ]);
  });

  it('records that the import wrote each value', async function () {
    const key = await createField('Shipping Address', 'address');
    const email = 'cf-import-source@example.com';
    const columns = ['line1', 'city'].map((sub) => `metafields.custom.${key}.${sub}`).join(',');

    await importCSV(`email,${columns}\n${email},1 High Street,London\n`);

    const member = await findMember(email);
    const writers: Array<{ written_by_type: string; written_by_id: string | null }> =
      await models.Base.knex('members_metafield_values')
        .where('member_id', member.id)
        .orderBy('path')
        .select('written_by_type', 'written_by_id');

    // An import has no id to give until runs are tracked, so it names its kind only.
    assert.deepEqual(
      writers.map(({ written_by_type: type, written_by_id: id }) => ({ type, id })),
      [
        { type: 'import', id: null },
        { type: 'import', id: null },
      ],
    );
  });
});
