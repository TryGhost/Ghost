import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import ObjectID from 'bson-objectid';
import type { SpanDocument } from '../../../core/server/lib/tracing/create-tracer';
import { assertTimeSince } from '../../utils/assertions';

const {
  agentProvider,
  assertions,
  dbUtils,
  fixtureManager,
  matchers,
  mockManager,
} = require('../../utils/e2e-framework');
const models = require('../../../core/server/models');

const {
  anyContentLength,
  anyContentVersion,
  anyErrorId,
  anyEtag,
  anyISODateTime,
  anyLocationFor,
  anyObjectId,
} = matchers;
const { cacheInvalidateHeaderNotSet } = assertions;

type StaffUser = { id: string; name: string | null };

type Segment = {
  id: string;
  name: string;
  slug: string;
  filter: string;
  created_at: string;
  updated_at: string;
  history?: { id: string; event: string; actor: StaffUser; created_at: string }[];
};

type ApiResponse = {
  headers: Record<string, string | undefined>;
  body: {
    segments: Segment[];
    settings: { key: string; value: string | null }[];
    users: { id: string; name: string }[];
    actions: {
      event: string;
      actor_type: string;
      context: string | null;
      resource?: { id: string; name: string };
    }[];
    errors: {
      type: string;
      message: string;
      code: string | null;
      context: string | null;
      property: string | null;
      details: { message: string }[] | null;
    }[];
  };
};

type ApiRequest = Promise<ApiResponse> & {
  body(payload: object): ApiRequest;
  expect(callback: (response: ApiResponse) => void): ApiRequest;
  expectStatus(status: number): ApiRequest;
  expectEmptyBody(): ApiRequest;
  matchHeaderSnapshot(match?: object): ApiRequest;
  matchBodySnapshot(match?: object): ApiRequest;
};

type AdminAgent = {
  get(url: string): ApiRequest;
  post(url: string): ApiRequest;
  put(url: string): ApiRequest;
  delete(url: string): ApiRequest;
  loginAs(email: string, password: string): Promise<void>;
  loginAsOwner(): Promise<void>;
  loginAsAdmin(): Promise<void>;
  loginAsEditor(): Promise<void>;
  loginAsAuthor(): Promise<void>;
  loginAsContributor(): Promise<void>;
  useZapierAdminAPIKey(): Promise<void>;
  useBackupAdminAPIKey(): Promise<void>;
};

const UNKNOWN_ID = '0123456789abcdef01234567';

/** A saved member view as Admin writes one. */
const memberView = (name: string, filter: string) => ({
  name,
  route: 'members',
  filter: { filter },
});

const readHeaders = { 'content-version': anyContentVersion, etag: anyEtag };
const writeHeaders = { ...readHeaders, 'content-length': anyContentLength };
const errorBody = { errors: [{ id: anyErrorId }] };
/** A segment in a response. Its id and its times are new each time. */
const anySegment = { id: anyObjectId, created_at: anyISODateTime, updated_at: anyISODateTime };
/** A response with one segment. */
const oneSegment = { segments: [anySegment] };

describe('Segments Admin API', function () {
  let agent: AdminAgent;

  /** Saves `value` as `shared_views` through the settings API, as Admin does. */
  async function saveSharedViews(value: string | null) {
    await agent
      .put('settings/')
      .body({ settings: [{ key: 'shared_views', value }] })
      .expectStatus(200);
  }

  /** `shared_views` as it is stored. */
  async function storedSharedViews() {
    const row = await models.Base.knex('settings').where('key', 'shared_views').first('value');
    return row?.value;
  }

  async function browse() {
    const { body } = await agent.get('segments/').expectStatus(200);
    return body.segments;
  }

  async function add(name: string, filter: string, extra: Record<string, unknown> = {}) {
    const { body } = await agent
      .post('segments/')
      .body({ segments: [{ ...extra, name, filter }] })
      .expectStatus(201)
      .expect(cacheInvalidateHeaderNotSet());
    return body.segments[0];
  }

  async function rename(id: string, name: string, extra: Record<string, unknown> = {}) {
    const { body } = await agent
      .put(`segments/${id}/`)
      .body({ segments: [{ ...extra, name }] })
      .expectStatus(200)
      .expect(cacheInvalidateHeaderNotSet());
    return body.segments[0];
  }

  async function edit(id: string, change: Record<string, unknown>) {
    const { body } = await agent
      .put(`segments/${id}/`)
      .body({ segments: [change] })
      .expectStatus(200)
      .expect(cacheInvalidateHeaderNotSet());
    return body.segments[0];
  }

  const reorder = (ids: string[]) =>
    agent.put('segments/').body({ segments: ids.map((id) => ({ id })) });

  // The error handler moves the message of a browse, read, add, edit or delete into the error's
  // context, and leaves a reorder's message where it is.
  async function reorderError(body: object) {
    const { body: response } = await agent.put('segments/').body(body).expectStatus(422);
    const [{ type, code, message, property, details }] = response.errors;
    return { type, code, message, property, issue: details?.[0].message ?? null };
  }

  /** The type, code, message and property of the validation error `request` is rejected with. */
  async function validationError(request: ApiRequest) {
    const { body } = await request.expectStatus(422);
    const [{ type, code, context, property }] = body.errors;
    return { type, code, context, property };
  }

  const addError = (segment: Record<string, unknown>) =>
    validationError(agent.post('segments/').body({ segments: [segment] }));

  const renameError = (id: string, change: Record<string, unknown>) =>
    validationError(agent.put(`segments/${id}/`).body({ segments: [change] }));

  /**
   * The field and message of the validation error that `request` is rejected with because its body
   * doesn't match the request schema. The framework rejects such a body before anything else
   * runs, with no code and the schema's issues as `details`.
   */
  async function bodyError(request: ApiRequest) {
    const { body } = await request.expectStatus(422);
    const [{ code, context, property, details }] = body.errors;
    assert.equal(code, null);
    assert.equal(context, 'Validation failed for body.');
    return { property, message: details?.[0].message };
  }

  const addBodyError = (body: object) => bodyError(agent.post('segments/').body(body));

  const renameBodyError = (id: string, change: Record<string, unknown>) =>
    bodyError(agent.put(`segments/${id}/`).body({ segments: [change] }));

  const NAME_TAKEN = {
    type: 'ValidationError',
    code: 'SEGMENT_NAME_TAKEN',
    context: 'A segment with this name already exists',
    property: 'name',
  };
  /** The validation error a segment's own rule rejects a request with. */
  const ruleError = (context: string, property: string, code: string | null = null) => ({
    type: 'ValidationError',
    code,
    context,
    property,
  });
  const NAME_EMPTY = ruleError('Name cannot be empty', 'name');
  const ofSegment = (error: ReturnType<typeof ruleError>, slug: string) => ({
    ...error,
    context: `${error.context} Segment: ${slug}`,
  });
  const SLUG_TAKEN = {
    type: 'ValidationError',
    code: 'SEGMENT_SLUG_TAKEN',
    context: 'A segment with this slug already exists',
    property: 'slug',
  };
  const SLUG_UNUSABLE = {
    type: 'ValidationError',
    code: 'SEGMENT_SLUG_UNUSABLE',
    context:
      "A filter can't name a segment by this slug, as it reads the slug as something else, such as a number or a date",
    property: 'slug',
  };
  const SLUG_MALFORMED = ruleError(
    'Slug can only contain lowercase letters and digits, in words joined by single hyphens',
    'slug',
  );
  const FILTER_UNPARSEABLE = ruleError("A segment's filter is not valid NQL.", 'filter');
  /** Filters the members filter parser can't read: cut off, unclosed and missing a colon. */
  const UNPARSEABLE_FILTERS = ['status:paid+', 'label:[vip', 'status paid'];

  /**
   * Stores a segment in the table as a version that didn't check a filter's syntax could have
   * saved it, and returns it.
   */
  async function storeSegment(
    segment: Pick<Segment, 'name' | 'slug' | 'filter'>,
  ): Promise<Segment> {
    // A time to the second, as the table holds times, so the segment compares as the API returns it
    const time = '2026-11-24T10:00:00.000Z';
    const stored = { id: ObjectID().toHexString(), ...segment, created_at: time, updated_at: time };
    await models.Base.knex('segments').insert({
      ...stored,
      sort_order: 0,
      created_at: new Date(time),
      updated_at: new Date(time),
    });
    return stored;
  }

  const ORDER_OUT_OF_DATE = {
    type: 'ValidationError',
    code: 'SEGMENT_ORDER_OUT_OF_DATE',
    message: 'The order must name every segment exactly once. Reload and try again.',
    property: 'id',
    issue: null,
  };

  /**
   * Waits until a statement on the segments table waits for a lock another transaction holds,
   * such as an insert of a slug that another transaction has inserted and not yet committed.
   */
  async function lockWaitOnSegments() {
    for (let tries = 0; tries < 250; tries += 1) {
      const [rows]: [{ waiting: number }[]] = await models.Base.knex.raw(
        `SELECT COUNT(*) AS waiting
           FROM performance_schema.data_lock_waits waits
           JOIN performance_schema.data_locks locks
             ON locks.ENGINE_LOCK_ID = waits.REQUESTING_ENGINE_LOCK_ID
          WHERE locks.OBJECT_SCHEMA = DATABASE() AND locks.OBJECT_NAME = 'segments'`,
      );
      if (rows[0].waiting > 0) {
        return;
      }
      await sleep(20);
    }
    assert.fail('Nothing waited for a lock on the segments table');
  }

  beforeAll(async function () {
    agent = await agentProvider.getAdminAPIAgent();
    await fixtureManager.init('users');
    await agent.loginAsOwner();
  });

  afterEach(async function () {
    await models.Base.knex('segments').del();
    await saveSharedViews('[]');
  });

  describe('GET /segments/', function () {
    it('returns no segments when none are saved', async function () {
      await agent
        .get('segments/')
        .expectStatus(200)
        .matchHeaderSnapshot(readHeaders)
        .matchBodySnapshot();
    });

    it('lists the segments', async function () {
      await add('VIP', 'label:vip');

      await agent
        .get('segments/')
        .expectStatus(200)
        .matchHeaderSnapshot(readHeaders)
        .matchBodySnapshot(oneSegment);
    });

    it('lists and returns a stored segment whose filter is not valid NQL', async function () {
      const stored = await storeSegment({ name: 'Broken', slug: 'broken', filter: 'status:paid+' });

      assert.deepEqual(await browse(), [stored]);
      const { body } = await agent.get(`segments/${stored.id}/`).expectStatus(200);
      assert.deepEqual(body.segments, [stored]);
    });
  });

  describe('POST /segments/', function () {
    it('adds a segment', async function () {
      await agent
        .post('segments/')
        .body({ segments: [{ name: 'VIP', filter: 'label:vip' }] })
        .expectStatus(201)
        .expect(cacheInvalidateHeaderNotSet())
        .matchHeaderSnapshot({ ...writeHeaders, location: anyLocationFor('segments') })
        .matchBodySnapshot(oneSegment);
    });

    it('returns when the segment was added, as the time it was last edited too', async function () {
      const adding = new Date();

      const segment = await add('VIP', 'label:vip');

      assertTimeSince(segment.created_at, adding);
      assert.equal(segment.updated_at, segment.created_at);
      assert.deepEqual(await browse(), [segment]);
      const { body } = await agent.get(`segments/${segment.id}/`).expectStatus(200);
      assert.deepEqual(body.segments, [segment]);
    });

    it('adds each segment after the others', async function () {
      await add('Free', 'status:free');
      await add('Paid', 'status:paid');
      await add('Comped', 'status:comped');

      assert.deepEqual(
        (await browse()).map((segment) => segment.name),
        ['Free', 'Paid', 'Comped'],
      );
    });

    it('saves the name without surrounding whitespace', async function () {
      const segment = await add('  VIP  ', 'label:vip');

      assert.equal(segment.name, 'VIP');
      assert.equal((await browse())[0].name, 'VIP');
    });

    it('rejects a name another segment has, ignoring case and whitespace', async function () {
      await add('VIP', 'label:vip');

      await agent
        .post('segments/')
        .body({ segments: [{ name: ' vip ', filter: 'label:gold' }] })
        .expectStatus(422)
        .matchHeaderSnapshot(writeHeaders)
        .matchBodySnapshot(errorBody);
      assert.equal((await browse()).length, 1);
    });

    it("rejects a name the database counts as another segment's", async function () {
      // MySQL's default collation ignores accents as well as case.
      await add('Cafe', 'label:cafe');

      assert.deepEqual(await addError({ name: 'Café', filter: 'label:accent' }), NAME_TAKEN);
      assert.equal((await browse()).length, 1);
    });

    it('accepts the name of a posts view', async function () {
      await saveSharedViews(
        JSON.stringify([{ name: 'Drafts', route: 'posts', filter: { type: 'draft' } }]),
      );

      assert.equal((await add('Drafts', 'status:free')).name, 'Drafts');
    });

    it('rejects an empty name', async function () {
      assert.deepEqual(await addError({ name: '   ', filter: 'label:vip' }), NAME_EMPTY);
      assert.deepEqual(await browse(), []);
    });

    it('accepts a name of up to 191 characters, counted after trimming', async function () {
      assert.equal((await add(`  ${'a'.repeat(191)}  `, 'label:a')).name, 'a'.repeat(191));
      assert.equal((await add('😀'.repeat(191), 'label:emoji')).name, '😀'.repeat(191));
    });

    it('rejects a name longer than 191 characters', async function () {
      assert.deepEqual(
        await addError({ name: 'a'.repeat(192), filter: 'label:a' }),
        ruleError('Name cannot be longer than 191 characters', 'name'),
      );
      assert.deepEqual(await browse(), []);
    });

    it('rejects an empty or missing filter', async function () {
      assert.deepEqual(
        await addError({ name: 'VIP', filter: '' }),
        ruleError('Filter cannot be empty', 'filter'),
      );
      assert.deepEqual(await addBodyError({ segments: [{ name: 'VIP' }] }), {
        property: 'body.segments.0.filter',
        message: 'Filter must be a string',
      });
    });

    it('rejects a filter longer than the table holds', async function () {
      // The column holds 65535 bytes, and "é" is two bytes.
      assert.equal((await add('Long', `label:${'x'.repeat(65529)}`)).filter.length, 65535);
      assert.deepEqual(
        await addError({ name: 'Longer', filter: 'é'.repeat(32768) }),
        ruleError('Filter cannot be longer than 65535 bytes', 'filter'),
      );
    });

    it.each([
      ['no segments key', {}],
      ['an empty segments array', { segments: [] }],
      [
        'two segments',
        {
          segments: [
            { name: 'VIP', filter: 'label:vip' },
            { name: 'Gold', filter: 'label:gold' },
          ],
        },
      ],
    ])('rejects a body with %s, as it must hold exactly one segment', async function (_, body) {
      assert.equal((await addBodyError(body)).property, 'body.segments');
      assert.deepEqual(await browse(), []);
    });

    it('rejects a field it does not know', async function () {
      await agent
        .post('segments/')
        .body({ segments: [{ name: 'VIP', filter: 'label:vip', colour: 'yellow' }] })
        .expectStatus(422)
        .matchHeaderSnapshot(writeHeaders)
        .matchBodySnapshot(errorBody);
      assert.deepEqual(await browse(), []);
    });

    it('ignores an id, which is read-only', async function () {
      const segment = await add('VIP', 'label:vip', { id: UNKNOWN_ID });

      assert.notEqual(segment.id, UNKNOWN_ID);
      assert.deepEqual(await browse(), [segment]);
    });

    it('ignores the times a request gives, which the server sets', async function () {
      const times = {
        created_at: '2020-01-01T00:00:00.000Z',
        updated_at: '2020-01-02T00:00:00.000Z',
      };
      const adding = new Date();

      const segment = await add('VIP', 'label:vip', times);

      assertTimeSince(segment.created_at, adding);
      assert.equal(segment.updated_at, segment.created_at);

      const renaming = new Date();
      const renamed = await rename(segment.id, 'Gold', times);

      assert.equal(renamed.created_at, segment.created_at);
      assertTimeSince(renamed.updated_at, renaming);
      assert.deepEqual(await browse(), [renamed]);
    });

    it('adds a segment under the slug it is given', async function () {
      const segment = await add('VIP', 'label:vip', { slug: 'customers' });

      assert.equal(segment.slug, 'customers');
      assert.deepEqual(await browse(), [segment]);
    });

    it('rejects a slug another segment has', async function () {
      await add('VIP', 'label:vip');

      assert.deepEqual(
        await addError({ name: 'Gold', filter: 'label:gold', slug: 'vip' }),
        SLUG_TAKEN,
      );
      assert.equal((await browse()).length, 1);
    });

    it("rejects a slug a filter can't name a segment by", async function () {
      // The filter parser reads these as a number and as no value
      for (const slug of ['2024', 'null']) {
        assert.deepEqual(
          await addError({ name: 'Gold', filter: 'label:gold', slug }),
          SLUG_UNUSABLE,
        );
      }
      const outOfFormat: [string, object][] = [
        ['Not a slug', SLUG_MALFORMED],
        ['VIP', SLUG_MALFORMED],
        ['a'.repeat(192), ruleError('Slug cannot be longer than 191 characters', 'slug')],
      ];
      for (const [slug, rejection] of outOfFormat) {
        assert.deepEqual(await addError({ name: 'Gold', filter: 'label:gold', slug }), rejection);
      }
      assert.deepEqual(
        await addBodyError({ segments: [{ name: 'Gold', filter: 'label:gold', slug: null }] }),
        { property: 'body.segments.0.slug', message: 'Slug must be a string' },
      );
      assert.deepEqual(await browse(), []);
    });

    it('mints a slug from the name, which the filter parser reads back without quotes', async function () {
      // Each name with the slug it mints, in the order they are added
      const slugs = [
        ['All paid', 'all-paid'],
        ['All paid!', 'all-paid-2'],
        ['Café crème', 'cafe-creme'],
        ['日本語', 'ri-ben-yu'],
        ["Sam's list", 'sams-list'],
        ['--Gold members!!', 'gold-members'],
        ['🎉', 'segment'],
        ['🎉🎉', 'segment-2'],
        ['2024', 'segment-2024'],
        ['007', 'segment-007'],
        ['Null', 'segment-null'],
        ['True', 'segment-true'],
        ['FALSE', 'segment-false'],
        ['now -1d', 'segment-now-1d'],
        [`${'a'.repeat(185)} bcdef`, 'a'.repeat(185)],
        [`${'a'.repeat(185)} bcdeg`, `${'a'.repeat(185)}-2`],
      ];

      for (const [name] of slugs) {
        await add(name, 'status:free');
      }

      assert.deepEqual(
        (await browse()).map(({ name, slug }) => [name, slug]),
        slugs,
      );
    });

    it('rejects a segment when every slug its name mints is taken', async function () {
      // A name mints its slug, and then that slug with -2 and so on up to -1000.
      const taken = ['vip', ...Array.from({ length: 999 }, (_, index) => `vip-${index + 2}`)];
      await models.Base.knex.batchInsert(
        'segments',
        taken.map((slug, index) => ({
          id: ObjectID().toHexString(),
          name: `Taken ${index}`,
          slug,
          filter: 'label:vip',
          sort_order: index,
          created_at: new Date(),
          updated_at: new Date(),
        })),
        500,
      );

      assert.deepEqual(await addError({ name: 'VIP', filter: 'label:vip' }), {
        type: 'ValidationError',
        code: 'SEGMENT_NO_FREE_SLUG',
        context: 'Could not mint a unique slug for this segment.',
        property: 'slug',
      });
      assert.equal((await browse()).length, taken.length);
    });

    it('gives a segment the next slug when another request takes its slug at the same time', async function () {
      // Another request adds a segment whose name mints the same slug, and commits it once this
      // request has read which slugs are taken and is waiting to insert its own.
      const other = await models.Base.knex.transaction();
      let adding: Promise<ApiResponse> | undefined;
      try {
        await other('segments').insert({
          id: ObjectID().toHexString(),
          name: 'All paid!',
          slug: 'all-paid',
          filter: 'status:paid',
          sort_order: 0,
          created_at: new Date(),
          updated_at: new Date(),
        });
        adding = Promise.resolve(
          agent
            .post('segments/')
            .body({ segments: [{ name: 'All paid', filter: 'status:paid' }] })
            .expectStatus(201),
        );
        await lockWaitOnSegments();
        await other.commit();

        const { body } = await adding;
        assert.equal(body.segments[0].slug, 'all-paid-2');
      } finally {
        if (!other.isCompleted()) {
          await other.rollback();
        }
        // The request waits on `other`, so once `other` has ended it finishes. It is awaited
        // here, so that it can't add a segment after this test has failed and been cleaned up.
        await adding?.catch(() => {});
      }
      assert.deepEqual(
        (await browse())
          .map(({ name, slug }) => ({ name, slug }))
          .sort((a, b) => a.slug.localeCompare(b.slug)),
        [
          { name: 'All paid!', slug: 'all-paid' },
          { name: 'All paid', slug: 'all-paid-2' },
        ],
      );
    });

    it('accepts a filter it does not check against members', async function () {
      assert.equal((await add('Odd', 'not_a_real_field:yes')).filter, 'not_a_real_field:yes');
    });

    it('rejects a filter that is not valid NQL', async function () {
      for (const filter of UNPARSEABLE_FILTERS) {
        assert.deepEqual(await addError({ name: 'Broken', filter }), FILTER_UNPARSEABLE);
      }
      assert.deepEqual(await browse(), []);
    });

    it('adds a segment with a filter another segment has, as a segment of its own', async function () {
      const first = await add('VIP', 'label:vip');
      const second = await add('Gold', 'label:vip');

      assert.notEqual(second.id, first.id);
      assert.deepEqual(await browse(), [first, second]);
    });

    it('rejects a slug it is given that another request takes at the same time', async function () {
      // Another request adds a segment with the slug, and commits it once this request has read
      // which slugs are taken and is waiting to insert its own.
      const other = await models.Base.knex.transaction();
      let adding: Promise<ApiResponse> | undefined;
      try {
        await other('segments').insert({
          id: ObjectID().toHexString(),
          name: 'Customers',
          slug: 'customers',
          filter: 'status:paid',
          sort_order: 0,
          created_at: new Date(),
          updated_at: new Date(),
        });
        adding = Promise.resolve(
          agent
            .post('segments/')
            .body({ segments: [{ name: 'VIP', filter: 'label:vip', slug: 'customers' }] })
            .expectStatus(422),
        );
        await lockWaitOnSegments();
        await other.commit();

        const { body } = await adding;
        const [{ type, code, context, property }] = body.errors;
        assert.deepEqual({ type, code, context, property }, SLUG_TAKEN);
      } finally {
        if (!other.isCompleted()) {
          await other.rollback();
        }
        // The request waits on `other`, so once `other` has ended it finishes. It is awaited
        // here, so that it can't add a segment after this test has failed and been cleaned up.
        await adding?.catch(() => {});
      }
      assert.deepEqual(
        (await browse()).map(({ name, slug }) => ({ name, slug })),
        [{ name: 'Customers', slug: 'customers' }],
      );
    });

    it('gives a segment a new id and the same slug when it is added again after being deleted', async function () {
      const first = await add('VIP', 'label:vip');
      await agent.delete(`segments/${first.id}/`).expectStatus(204);

      const second = await add('VIP', 'label:vip');

      assert.notEqual(second.id, first.id);
      assert.equal(second.slug, 'vip');
    });

    it('rejects a name that another request takes at the same time', async function () {
      const responses = await Promise.all(
        ['label:one', 'label:two'].map((filter) =>
          agent.post('segments/').body({ segments: [{ name: 'Same', filter }] }),
        ),
      );

      const rejected = responses.flatMap(({ body }) => body.errors ?? []);
      assert.deepEqual(
        rejected.map(({ type, code, context, property }) => ({ type, code, context, property })),
        [NAME_TAKEN],
      );
      assert.deepEqual(
        (await browse()).map(({ name }) => name),
        ['Same'],
      );
    });

    it('keeps every segment added at the same time', async function () {
      const names = ['One', 'Two', 'Three', 'Four', 'Five'];

      await Promise.all(names.map((name) => add(name, `label:${name.toLowerCase()}`)));

      assert.deepEqual((await browse()).map((segment) => segment.name).sort(), [...names].sort());
    });
  });

  describe('GET /segments/:id/', function () {
    it('returns the segment', async function () {
      const { id } = await add('VIP', 'label:vip');

      await agent
        .get(`segments/${id}/`)
        .expectStatus(200)
        .matchHeaderSnapshot(readHeaders)
        .matchBodySnapshot(oneSegment);
    });

    it('returns a 404 for an id no segment has', async function () {
      await agent
        .get(`segments/${UNKNOWN_ID}/?include=history`)
        .expectStatus(404)
        .matchHeaderSnapshot(writeHeaders)
        .matchBodySnapshot(errorBody);
    });
  });

  describe('GET /segments/:id/?include=history', function () {
    async function signedIn(): Promise<StaffUser> {
      const { body } = await agent.get('users/me/').expectStatus(200);
      const [{ id, name }] = body.users;
      return { id, name };
    }

    /** Each entry of the segment's history as its event and the staff user who made it. */
    async function history(id: string) {
      const { body } = await agent.get(`segments/${id}/?include=history`).expectStatus(200);
      const [{ history: entries }] = body.segments;
      assert.ok(entries);
      return entries;
    }

    const whoDidWhat = (entries: NonNullable<Segment['history']>) =>
      entries.map(({ event, actor }) => [event, actor]);

    // Each sign-in counts towards the login attempt limit, so clear it before signing the
    // owner back in.
    afterEach(async function () {
      await dbUtils.truncate('rate_limits');
      await agent.loginAsOwner();
    });

    it('returns who added the segment and each edit of it by whom, newest first', async function () {
      const owner = await signedIn();
      const segment = await add('VIP', 'label:vip');
      await agent.loginAsAdmin();
      const admin = await signedIn();
      await rename(segment.id, 'Gold');
      await agent.loginAsOwner();
      await edit(segment.id, { filter: 'label:gold' });
      // A reorder is not an edit, so the owner stays the last to edit the segment.
      await agent.loginAsAdmin();
      await reorder([segment.id]).expectStatus(200);

      const entries = await history(segment.id);

      assert.deepEqual(whoDidWhat(entries), [
        ['edited', owner],
        ['edited', admin],
        ['added', owner],
      ]);
      assert.deepEqual(Object.keys(entries[0]).sort(), ['actor', 'created_at', 'event', 'id']);
      assert.match(entries[0].created_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.000Z$/);
    });

    it('returns who edited a segment that History has no record of adding', async function () {
      const owner = await signedIn();
      const stored = await storeSegment({ name: 'Free', slug: 'free', filter: 'status:free' });
      assert.deepEqual(await history(stored.id), []);

      await rename(stored.id, 'Free members');

      assert.deepEqual(whoDidWhat(await history(stored.id)), [['edited', owner]]);
    });

    it('returns the id of a staff user who has since been deleted, without a name', async function () {
      const email = 'segment-author@example.com';
      const password = 'Lantern-Orbit-52';
      const author = await models.User.add(
        { name: 'Segment author', email, password, roles: ['Administrator'] },
        { context: { internal: true } },
      );
      await agent.loginAs(email, password);
      const { id } = await add('VIP', 'label:vip');
      await agent.loginAsOwner();

      await agent.delete(`users/${author.id}/`).expectStatus(204);

      assert.deepEqual(whoDidWhat(await history(id)), [['added', { id: author.id, name: null }]]);
    });
  });

  describe('PUT /segments/:id/', function () {
    it('renames the segment', async function () {
      const { id } = await add('VIP', 'label:vip');

      await agent
        .put(`segments/${id}/`)
        .body({ segments: [{ name: 'Very important' }] })
        .expectStatus(200)
        .expect(cacheInvalidateHeaderNotSet())
        .matchHeaderSnapshot(writeHeaders)
        .matchBodySnapshot(oneSegment);
    });

    it('returns when the segment was renamed, and keeps when it was added', async function () {
      const segment = await add('VIP', 'label:vip');
      const renaming = new Date();

      const renamed = await rename(segment.id, 'Very important');

      assert.equal(renamed.created_at, segment.created_at);
      assertTimeSince(renamed.updated_at, renaming);
      assert.deepEqual(await browse(), [renamed]);
    });

    it('keeps when the segment was last edited on a rename to the name it has', async function () {
      const segment = await add('VIP', 'label:vip');

      assert.deepEqual(await rename(segment.id, 'VIP'), segment);
      assert.deepEqual(await browse(), [segment]);

      const renamed = await rename(segment.id, 'Gold');
      // Earlier than the rename that follows can be, so a write of the time would show.
      await models.Base.knex('segments')
        .where('id', segment.id)
        .update({ updated_at: '2020-01-01 00:00:00' });

      const unchanged = await rename(segment.id, 'Gold');

      assert.deepEqual(unchanged, { ...renamed, updated_at: '2020-01-01T00:00:00.000Z' });
      assert.deepEqual(await browse(), [unchanged]);
    });

    it('keeps the segment in its place, and its id and its slug the same', async function () {
      await add('Free', 'status:free');
      const paid = await add('Paid', 'status:paid');
      await add('Comped', 'status:comped');

      const renamed = await rename(paid.id, 'Paying');

      assert.equal(renamed.id, paid.id);
      assert.equal(renamed.slug, 'paid');
      assert.deepEqual(
        (await browse()).map((segment) => segment.name),
        ['Free', 'Paying', 'Comped'],
      );
    });

    it('accepts the name the segment already has, in another case', async function () {
      const { id } = await add('VIP', 'label:vip');

      assert.equal((await rename(id, ' vip ')).name, 'vip');
    });

    it('rejects a name another segment has', async function () {
      await add('VIP', 'label:vip');
      const { id } = await add('Gold', 'label:gold');

      assert.deepEqual(await renameError(id, { name: 'Vip' }), NAME_TAKEN);
    });

    it('rejects an empty name', async function () {
      const { id } = await add('VIP', 'label:vip');

      assert.deepEqual(await renameError(id, { name: '' }), ofSegment(NAME_EMPTY, 'vip'));
    });

    it('accepts the segment as GET returns it', async function () {
      const { id } = await add('VIP', 'label:vip');
      const { body } = await agent.get(`segments/${id}/`).expectStatus(200);

      const saved = await agent
        .put(`segments/${id}/`)
        .body(body)
        .expectStatus(200)
        .expect(cacheInvalidateHeaderNotSet());

      assert.deepEqual(saved.body, body);
      assert.deepEqual(await browse(), body.segments);
    });

    it('changes only the filter when the name is not given, keeping the segment in its place', async function () {
      await add('Free', 'status:free');
      const paid = await add('Paid', 'status:paid');
      await add('Comped', 'status:comped');
      // Renamed since a client read it, which a change of filter alone must not undo
      await rename(paid.id, 'Paying');

      const { id, name, slug, filter } = await edit(paid.id, { filter: 'status:paid+label:vip' });

      assert.deepEqual(
        { id, name, slug, filter },
        { id: paid.id, name: 'Paying', slug: 'paid', filter: 'status:paid+label:vip' },
      );
      assert.deepEqual(
        (await browse()).map((segment) => [segment.name, segment.filter]),
        [
          ['Free', 'status:free'],
          ['Paying', 'status:paid+label:vip'],
          ['Comped', 'status:comped'],
        ],
      );
    });

    it('changes the name and the filter together', async function () {
      const segment = await add('VIP', 'label:vip');

      const edited = await edit(segment.id, { name: 'Gold', filter: 'label:gold' });

      assert.deepEqual(edited, {
        ...segment,
        name: 'Gold',
        filter: 'label:gold',
        updated_at: edited.updated_at,
      });
      assert.deepEqual(await browse(), [edited]);
    });

    it('returns when the filter was changed, and keeps when the segment was last edited for a save that changes nothing', async function () {
      const segment = await add('VIP', 'label:vip');
      // Earlier than an edit can be, so a write of the time would show.
      const editedEarlier = () =>
        models.Base.knex('segments')
          .where('id', segment.id)
          .update({ updated_at: '2020-01-01 00:00:00' });
      await editedEarlier();
      const changing = new Date();

      const changed = await edit(segment.id, { filter: 'label:gold' });

      assert.equal(changed.created_at, segment.created_at);
      assertTimeSince(changed.updated_at, changing);

      await editedEarlier();
      const { body } = await agent.get(`segments/${segment.id}/`).expectStatus(200);
      const [stored] = body.segments;
      assert.equal(stored.updated_at, '2020-01-01T00:00:00.000Z');
      for (const change of [stored, { name: 'VIP', filter: 'label:gold' }, {}]) {
        assert.deepEqual(await edit(segment.id, change), stored);
      }
    });

    it('rejects a different filter that is not valid NQL for its syntax', async function () {
      const segment = await add('VIP', 'label:vip');

      for (const filter of UNPARSEABLE_FILTERS) {
        assert.deepEqual(
          await renameError(segment.id, { name: 'VIP', filter }),
          ofSegment(FILTER_UNPARSEABLE, 'vip'),
        );
      }
      assert.deepEqual(await browse(), [segment]);
    });

    it('rejects an edit that keeps the filter of a stored segment whose filter is not valid NQL', async function () {
      const stored = await storeSegment({ name: 'Broken', slug: 'broken', filter: 'status:paid+' });

      const rejection = ofSegment(FILTER_UNPARSEABLE, 'broken');
      assert.deepEqual(await renameError(stored.id, { name: 'Still broken' }), rejection);
      assert.deepEqual(await renameError(stored.id, stored), rejection);
      assert.deepEqual(
        await renameError(stored.id, { ...stored, name: 'Still broken' }),
        rejection,
      );
      assert.deepEqual(await browse(), [stored]);
    });

    it('keeps the stored name when an edit does not give one', async function () {
      const stored = await storeSegment({ name: ' VIP ', slug: 'vip', filter: 'label:vip' });

      assert.deepEqual(await edit(stored.id, {}), stored);
      assert.equal((await edit(stored.id, { filter: 'label:gold' })).name, ' VIP ');
    });

    it('accepts an edit that gives a stored segment whose filter is not valid NQL a valid one', async function () {
      const stored = await storeSegment({ name: 'Broken', slug: 'broken', filter: 'status:paid+' });

      const fixed = await edit(stored.id, { filter: 'status:paid' });

      assert.deepEqual(fixed, { ...stored, filter: 'status:paid', updated_at: fixed.updated_at });
      assert.deepEqual(await browse(), [fixed]);
    });

    it('rejects a different slug, and changes nothing', async function () {
      const { id } = await add('VIP', 'label:vip');
      await add('Gold', 'label:gold');

      assert.deepEqual(await renameError(id, { name: 'Very important', slug: 'gold' }), {
        type: 'ValidationError',
        code: 'SEGMENT_SLUG_CHANGED',
        context: "A segment's slug cannot be changed",
        property: 'slug',
      });
      assert.deepEqual(await renameError(id, { name: 'Very important', slug: 'Gold!' }), {
        type: 'ValidationError',
        code: 'SEGMENT_SLUG_CHANGED',
        context: "A segment's slug cannot be changed",
        property: 'slug',
      });
      for (const slug of [null, 7, ['vip'], { slug: 'vip' }]) {
        assert.deepEqual(await renameBodyError(id, { name: 'Very important', slug }), {
          property: 'body.segments.0.slug',
          message: 'Slug must be a string',
        });
      }
      assert.deepEqual(
        (await browse()).map(({ name, slug }) => ({ name, slug })),
        [
          { name: 'VIP', slug: 'vip' },
          { name: 'Gold', slug: 'gold' },
        ],
      );
    });

    it('rejects a field it does not know, rather than renaming the segment', async function () {
      const segment = await add('VIP', 'label:vip');

      assert.deepEqual(await renameBodyError(segment.id, { name: 'Gold', fliter: 'label:gold' }), {
        property: 'body.segments.0',
        message: 'Unrecognized key: "fliter"',
      });
      assert.deepEqual(await browse(), [segment]);
    });

    it('returns a 404 for an id no segment has', async function () {
      await agent
        .put(`segments/${UNKNOWN_ID}/`)
        .body({ segments: [{ name: 'VIP' }] })
        .expectStatus(404)
        .matchHeaderSnapshot(writeHeaders)
        .matchBodySnapshot(errorBody);
    });
  });

  describe('PUT /segments/', function () {
    const names = async () => (await browse()).map((segment) => segment.name);

    it('puts the segments in the order given, and returns them in it', async function () {
      const free = await add('Free', 'status:free');
      const paid = await add('Paid', 'status:paid');
      const comped = await add('Comped', 'status:comped');

      await reorder([comped.id, free.id, paid.id])
        .expectStatus(200)
        .expect(cacheInvalidateHeaderNotSet())
        .matchHeaderSnapshot(writeHeaders)
        .matchBodySnapshot({ segments: [anySegment, anySegment, anySegment] });
      assert.deepEqual(await names(), ['Comped', 'Free', 'Paid']);
    });

    it('accepts the segments as GET returns them', async function () {
      await add('Free', 'status:free');
      await add('Paid', 'status:paid');
      const segments = (await browse()).reverse();

      const { body } = await agent.put('segments/').body({ segments }).expectStatus(200);

      assert.deepEqual(body.segments, segments);
      assert.deepEqual(await browse(), segments);
    });

    it('lists a segment added after a reorder last', async function () {
      const free = await add('Free', 'status:free');
      const paid = await add('Paid', 'status:paid');
      await reorder([paid.id, free.id]).expectStatus(200);

      await add('Comped', 'status:comped');

      assert.deepEqual(await names(), ['Paid', 'Free', 'Comped']);
    });

    it('does not return a segment another request deletes at the same time', async function () {
      const free = await add('Free', 'status:free');
      const paid = await add('Paid', 'status:paid');
      const comped = await add('Comped', 'status:comped');
      // Another request deletes a segment, and commits once this reorder is waiting for it.
      const other = await models.Base.knex.transaction();
      let reordering: Promise<ApiResponse> | undefined;
      try {
        await other('segments').where('id', comped.id).del();
        reordering = Promise.resolve(reorder([paid.id, free.id]).expectStatus(200));
        await lockWaitOnSegments();
        await other.commit();

        const { body } = await reordering;
        assert.deepEqual(
          body.segments.map(({ name }) => name),
          ['Paid', 'Free'],
        );
      } finally {
        if (!other.isCompleted()) {
          await other.rollback();
        }
        // So that it can't change the segments after this test has failed and been cleaned up.
        await reordering?.catch(() => {});
      }
      assert.deepEqual(await names(), ['Paid', 'Free']);
    });

    it('rejects an order that leaves a segment out, names one twice or names a deleted one, and changes nothing', async function () {
      const free = await add('Free', 'status:free');
      const paid = await add('Paid', 'status:paid');
      const deleted = await add('Comped', 'status:comped');
      await agent.delete(`segments/${deleted.id}/`).expectStatus(204);

      await reorder([paid.id])
        .expectStatus(422)
        .matchHeaderSnapshot(writeHeaders)
        .matchBodySnapshot(errorBody);
      for (const ids of [
        [],
        [paid.id, free.id, free.id],
        [paid.id, free.id, deleted.id],
        [paid.id, UNKNOWN_ID],
      ]) {
        assert.deepEqual(
          await reorderError({ segments: ids.map((id) => ({ id })) }),
          ORDER_OUT_OF_DATE,
        );
      }
      assert.deepEqual(await names(), ['Free', 'Paid']);
    });

    it('rejects a segment without its id', async function () {
      await add('Free', 'status:free');

      assert.deepEqual(await reorderError({ segments: [{ name: 'Free' }] }), {
        type: 'ValidationError',
        code: null,
        message: 'Validation failed for body.',
        property: 'body.segments.0.id',
        issue: 'Id must be a string',
      });
      assert.deepEqual(await names(), ['Free']);
    });

    it('leaves when each segment was last edited as it was', async function () {
      /** Each segment's id with the time it was last edited. */
      const lastEdited = (segments: Segment[]) =>
        Object.fromEntries(segments.map(({ id, updated_at: updatedAt }) => [id, updatedAt]));
      const free = await add('Free', 'status:free');
      const paid = await add('Paid', 'status:paid');
      // Earlier than the reorder can be, so a reorder that wrote the time would show.
      await models.Base.knex('segments').update({
        created_at: '2020-01-01 00:00:00',
        updated_at: '2020-01-01 00:00:00',
      });
      await rename(paid.id, 'Paying');
      const before = lastEdited(await browse());

      const { body } = await reorder([paid.id, free.id]).expectStatus(200);

      assert.deepEqual(lastEdited(body.segments), before);
      assert.deepEqual(lastEdited(await browse()), before);
    });
  });

  describe('DELETE /segments/:id/', function () {
    it('removes the segment', async function () {
      await add('Free', 'status:free');
      const { id } = await add('VIP', 'label:vip');

      await agent
        .delete(`segments/${id}/`)
        .expectStatus(204)
        .expectEmptyBody()
        .expect(cacheInvalidateHeaderNotSet())
        .matchHeaderSnapshot(readHeaders);
      assert.deepEqual(
        (await browse()).map((segment) => segment.name),
        ['Free'],
      );
      await agent.get(`segments/${id}/`).expectStatus(404);
    });

    it('returns a 404 for an id no segment has', async function () {
      await agent
        .delete(`segments/${UNKNOWN_ID}/`)
        .expectStatus(404)
        .matchHeaderSnapshot(writeHeaders)
        .matchBodySnapshot(errorBody);
    });
  });

  describe('the saved views setting', function () {
    const postsView = { name: 'Drafts', route: 'posts', filter: { type: 'draft' }, color: 'blue' };

    it('leaves the setting, which holds the views of the posts list, as it is', async function () {
      const stored = JSON.stringify([postsView]);
      await saveSharedViews(stored);

      const { id } = await add('VIP', 'label:vip');
      await rename(id, 'Gold');
      await reorder([id]).expectStatus(200);
      await agent.delete(`segments/${id}/`).expectStatus(204);

      assert.equal(await storedSharedViews(), stored);
    });

    it('does not list a member view saved through the settings API', async function () {
      await saveSharedViews(JSON.stringify([postsView, memberView('VIP', 'label:vip')]));

      assert.deepEqual(await browse(), []);
      assert.equal((await add('VIP', 'label:vip')).name, 'VIP');
    });
  });

  describe('spans', function () {
    let metrics: { tracked(name: string): SpanDocument[] };

    type Command = 'add' | 'edit' | 'reorder' | 'delete';
    const spans = (command: Command) => metrics.tracked(`segments.${command}`);
    const failedSpans = (command: Command) =>
      spans(command).filter(({ event }) => event.outcome === 'failure');

    beforeEach(function () {
      metrics = mockManager.mockMetrics();
    });

    afterEach(function () {
      mockManager.restore();
    });

    it('records a successful span for each add, rename, reorder and delete', async function () {
      const { id } = await add('VIP', 'label:vip');
      await rename(id, 'Gold');
      await reorder([id]).expectStatus(200);
      await agent.delete(`segments/${id}/`).expectStatus(204);

      for (const command of ['add', 'edit', 'reorder', 'delete'] as const) {
        expect(spans(command)).toMatchObject([{ event: { outcome: 'success' } }]);
      }
      for (const command of ['add', 'reorder', 'delete'] as const) {
        assert.deepEqual(spans(command)[0].labels, {});
      }
    });

    it('records what an edit changed', async function () {
      const { id } = await add('VIP', 'label:vip');

      await rename(id, 'Gold');
      await edit(id, { filter: 'label:gold' });
      await edit(id, { name: 'Silver', filter: 'label:silver' });

      assert.deepEqual(
        spans('edit').map(({ labels }) => labels),
        [
          { renamed: true },
          { conditions_changed: true },
          { renamed: true, conditions_changed: true },
        ],
      );
    });

    it('records why a change was rejected', async function () {
      const { id } = await add('VIP', 'label:vip');
      await add('Free', 'status:free');

      await addError({ name: 'vip', filter: 'label:gold' });
      await addError({ name: 'Gold', filter: 'label:gold', slug: 'vip' });
      await addError({ name: 'Gold', filter: 'label:gold', slug: '2024' });
      await renameError(id, { name: 'Free' });
      await renameError(id, { filter: 'segment:free' });
      await renameError(id, { name: 'VIP', slug: 'free' });
      await agent
        .put(`segments/${UNKNOWN_ID}/`)
        .body({ segments: [{ name: 'Gold' }] })
        .expectStatus(404);
      await agent.delete(`segments/${UNKNOWN_ID}/`).expectStatus(404);
      await reorder([id]).expectStatus(422);

      const rejected = (type: string, rejection: string) => ({
        error: { type },
        labels: { rejection },
      });
      // A span records an error's code as its type, when the error has one.
      expect(failedSpans('add')).toMatchObject([
        rejected('SEGMENT_NAME_TAKEN', 'name_taken'),
        rejected('SEGMENT_SLUG_TAKEN', 'slug_taken'),
        rejected('SEGMENT_SLUG_UNUSABLE', 'slug_unusable'),
      ]);
      expect(failedSpans('edit')).toMatchObject([
        rejected('SEGMENT_NAME_TAKEN', 'name_taken'),
        rejected('ValidationError', 'invalid'),
        rejected('SEGMENT_SLUG_CHANGED', 'slug_changed'),
        rejected('NotFoundError', 'not_found'),
      ]);
      expect(failedSpans('delete')).toMatchObject([rejected('NotFoundError', 'not_found')]);
      expect(failedSpans('reorder')).toMatchObject([
        rejected('SEGMENT_ORDER_OUT_OF_DATE', 'order_out_of_date'),
      ]);
    });

    it('records a name the database counts as taken as a rejection', async function () {
      await add('Cafe', 'label:cafe');

      await addError({ name: 'Café', filter: 'label:accent' });

      expect(failedSpans('add')).toMatchObject([
        { error: { type: 'SEGMENT_NAME_TAKEN' }, labels: { rejection: 'name_taken' } },
      ]);
    });

    it('records a filter that is not valid NQL as a rejection', async function () {
      const { id } = await add('VIP', 'label:vip');

      await addError({ name: 'Gold', filter: 'label:gold+' });
      await renameError(id, { name: 'VIP', filter: 'label:gold+' });

      const unparseable = [
        { error: { type: 'ValidationError' }, labels: { rejection: 'invalid' } },
      ];
      expect(failedSpans('add')).toMatchObject(unparseable);
      expect(failedSpans('edit')).toMatchObject(unparseable);
    });

    it('marks a rename to the same name as unchanged', async function () {
      const { id } = await add('VIP', 'label:vip');

      await rename(id, 'VIP');

      expect(spans('edit')).toMatchObject([
        { event: { outcome: 'success' }, labels: { unchanged: true } },
      ]);
    });

    it('records no span for a request that fails body validation, or for a read', async function () {
      await addBodyError({ segments: [{ name: 7, filter: 'label:vip' }] });
      await reorderError({ segments: [{ name: 'VIP' }] });
      await browse();

      assert.deepEqual(
        [...spans('add'), ...spans('edit'), ...spans('reorder'), ...spans('delete')],
        [],
      );
    });
  });

  describe('History', function () {
    let adminId: string;

    type StoredAction = { resource_id: string; event: string; context: string };

    /** The administrator's actions on segments, as they're stored, in the order they were made. */
    const segmentActions = async () => {
      const actions: StoredAction[] = await models.Base.knex('actions')
        .where({ resource_type: 'segment', actor_id: adminId, actor_type: 'user' })
        .orderBy('id')
        .select('resource_id', 'event', 'context');
      return actions.map(({ context, ...action }) => ({ ...action, context: JSON.parse(context) }));
    };

    beforeEach(async function () {
      await agent.loginAsAdmin();
      adminId = (await agent.get('users/me/').expectStatus(200)).body.users[0].id;
      await models.Base.knex('actions').where({ actor_id: adminId }).del();
    });

    afterEach(async function () {
      await dbUtils.truncate('rate_limits');
      await agent.loginAsOwner();
    });

    it('records each change as an action on the segment, with the name it then had', async function () {
      const { id } = await add('VIP', 'label:vip');
      await rename(id, 'Gold');
      await agent.delete(`segments/${id}/`).expectStatus(204);

      assert.deepEqual(await segmentActions(), [
        { resource_id: id, event: 'added', context: { primary_name: 'VIP' } },
        {
          resource_id: id,
          event: 'edited',
          context: { primary_name: 'Gold', previous_name: 'VIP' },
        },
        { resource_id: id, event: 'deleted', context: { primary_name: 'Gold' } },
      ]);
    });

    it('records a change of filter apart from a rename, as an action for each', async function () {
      const { id } = await add('VIP', 'label:vip');

      await edit(id, { filter: 'label:gold' });
      await edit(id, { name: 'Gold', filter: 'label:platinum' });

      const conditionsChanged = (name: string) => ({
        resource_id: id,
        event: 'edited',
        context: { primary_name: name, action_name: 'conditions_changed' },
      });
      assert.deepEqual((await segmentActions()).slice(1), [
        conditionsChanged('VIP'),
        {
          resource_id: id,
          event: 'edited',
          context: { primary_name: 'Gold', previous_name: 'VIP' },
        },
        conditionsChanged('Gold'),
      ]);
    });

    it('records nothing for a rename to the name the segment already has', async function () {
      const { id } = await add('VIP', 'label:vip');
      const recorded = (await segmentActions()).length;

      assert.equal((await rename(id, 'VIP')).name, 'VIP');

      assert.equal((await segmentActions()).length, recorded);
    });

    it('loads the segment as the resource of the action', async function () {
      const { id } = await add('VIP', 'label:vip');

      const filter = encodeURIComponent(`resource_type:segment+actor_id:'${adminId}'`);
      const { body } = await agent
        .get(`actions/?filter=${filter}&include=resource`)
        .expectStatus(200);

      assert.equal(body.actions.length, 1);
      assert.equal(body.actions[0].resource?.id, id);
      assert.equal(body.actions[0].resource?.name, 'VIP');
    });

    // The saved views setting holds the posts list's views, and is still saved as a setting.
    it('records no segment action for a save of the saved views setting', async function () {
      await saveSharedViews(JSON.stringify([memberView('Free', 'status:free')]));

      assert.deepEqual(await segmentActions(), []);
    });
  });

  describe('permissions', function () {
    // Each sign-in counts towards the login attempt limit, so clear it before signing the
    // owner back in.
    afterEach(async function () {
      await dbUtils.truncate('rate_limits');
      await agent.loginAsOwner();
    });

    it('lets an administrator add, rename, reorder and remove segments', async function () {
      await agent.loginAsAdmin();

      const { id } = await add('VIP', 'label:vip');
      await rename(id, 'Gold');
      await reorder([id]).expectStatus(200);
      await agent.delete(`segments/${id}/`).expectStatus(204);
      assert.deepEqual(await browse(), []);
    });

    it('lets an Admin integration add, edit, reorder and remove segments', async function () {
      await agent.useZapierAdminAPIKey();

      const vip = await add('VIP', 'label:vip');
      const gold = await add('Gold', 'label:gold');
      await rename(vip.id, 'Platinum');
      assert.equal((await edit(vip.id, { filter: 'label:platinum' })).filter, 'label:platinum');
      await reorder([gold.id, vip.id]).expectStatus(200);
      assert.deepEqual(
        (await browse()).map((segment) => segment.name),
        ['Gold', 'Platinum'],
      );
      await agent.delete(`segments/${vip.id}/`).expectStatus(204);
      await agent.delete(`segments/${gold.id}/`).expectStatus(204);
      assert.deepEqual(await browse(), []);
    });

    it('holds an Admin integration to the same rules', async function () {
      await add('VIP', 'label:vip');
      await agent.useZapierAdminAPIKey();

      assert.deepEqual(await addError({ name: 'vip', filter: 'label:gold' }), NAME_TAKEN);
      await reorder([]).expectStatus(422);
    });

    it('records the Admin integration as the actor of its changes', async function () {
      const zapier = await models.Base.knex('integrations').where({ slug: 'zapier' }).first('id');
      await agent.useZapierAdminAPIKey();

      const { id } = await add('VIP', 'label:vip');

      assert.deepEqual(
        await models.Base.knex('actions')
          .where({ resource_type: 'segment', resource_id: id })
          .select('event', 'actor_type', 'actor_id'),
        [{ event: 'added', actor_type: 'integration', actor_id: zapier.id }],
      );
    });

    it.each([
      ['an editor', (a: AdminAgent) => a.loginAsEditor()],
      ['an author', (a: AdminAgent) => a.loginAsAuthor()],
    ])(
      'lets %s list segments and who changed them but not change them',
      async function (_role, signIn) {
        const { id } = await add('VIP', 'label:vip');
        await signIn(agent);

        assert.deepEqual(
          (await browse()).map((segment) => segment.name),
          ['VIP'],
        );
        // A segment's history is for everyone who can read the segment, not only for those who
        // can read History.
        const { body } = await agent.get(`segments/${id}/?include=history`).expectStatus(200);
        assert.deepEqual(
          body.segments[0].history?.map(({ event, actor }) => [event, actor.name]),
          [['added', 'Joe Bloggs']],
        );
        await agent
          .post('segments/')
          .body({ segments: [{ name: 'Gold', filter: 'label:gold' }] })
          .expectStatus(403);
        await agent
          .put(`segments/${id}/`)
          .body({ segments: [{ name: 'Gold' }] })
          .expectStatus(403);
        await reorder([id]).expectStatus(403);
        await agent.delete(`segments/${id}/`).expectStatus(403);
      },
    );

    // The framework validates a request's body before it checks permissions, so a caller who
    // can't change segments learns that an invalid body is invalid before being refused.
    it('validates the body before checking that the caller can change segments', async function () {
      const { id } = await add('VIP', 'label:vip');
      await agent.loginAsEditor();

      const NAME_NOT_TEXT = { property: 'body.segments.0.name', message: 'Name must be a string' };
      assert.deepEqual(
        await addBodyError({ segments: [{ name: 7, filter: 'label:gold' }] }),
        NAME_NOT_TEXT,
      );
      await agent
        .post('segments/')
        .body({ segments: [{ name: 'Gold', filter: 'label:gold' }] })
        .expectStatus(403);

      assert.deepEqual(await renameBodyError(id, { name: 7 }), NAME_NOT_TEXT);
      await agent
        .put(`segments/${id}/`)
        .body({ segments: [{ name: 'Gold' }] })
        .expectStatus(403);
    });

    it('keeps out a contributor', async function () {
      const { id } = await add('VIP', 'label:vip');
      await agent.loginAsContributor();

      await agent.get('segments/').expectStatus(403);
      await agent.get(`segments/${id}/`).expectStatus(403);
    });

    it('keeps out an integration that cannot read settings', async function () {
      await agent.useBackupAdminAPIKey();

      await agent.get('settings/').expectStatus(403);
      await agent
        .get('segments/')
        .expectStatus(403)
        .matchHeaderSnapshot(writeHeaders)
        .matchBodySnapshot(errorBody);
    });
  });
});
