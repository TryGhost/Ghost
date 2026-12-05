import assert from 'node:assert/strict';
import ObjectID from 'bson-objectid';
import type { Knex } from 'knex';

// Required rather than imported, so the test shares the module instances Ghost boots with.
const { agentProvider, fixtureManager, mockManager } = require('../../utils/e2e-framework');
const models = require('../../../core/server/models');
const segments: typeof import('../../../core/server/services/segments') = require('../../../core/server/services/segments');
const {
  SegmentNotFoundError,
}: typeof import('../../../core/server/services/segments/errors') = require('../../../core/server/services/segments/errors');
const {
  SegmentId,
}: typeof import('../../../core/server/services/segments/models') = require('../../../core/server/services/segments/models');

type Agent = Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>>;

/** The members this suite adds, by first name, in the order it adds them. */
const NAMES = ['ada', 'grace', 'alan', 'linus', 'katherine'] as const;
type Name = (typeof NAMES)[number];

const emailOf = (name: Name) => `${name}@segment-members.example`;

/** What the filters below name, known once the suite has set its data up. */
interface Site {
  newsletterSlug: string;
}

/**
 * A segment's filter of each kind, and the members it selects from the suite's data. Each selects
 * some members and leaves others out.
 */
const SEGMENTS: ReadonlyArray<{ kind: string; filter: (site: Site) => string; expect: Name[] }> = [
  { kind: 'a member column', filter: () => 'status:paid', expect: ['grace', 'alan'] },
  { kind: 'a label', filter: () => 'label:[vip]', expect: ['ada', 'grace'] },
  {
    kind: 'newsletter subscription',
    filter: () => 'subscribed:true',
    expect: ['ada', 'grace', 'katherine'],
  },
  {
    kind: 'a custom field',
    filter: () => "(metafields.identity:'custom.company'+metafields.value:'Ghost')",
    expect: ['ada'],
  },
  {
    kind: 'either of two relations',
    filter: ({ newsletterSlug }) => `label:[founder],newsletters.slug:${newsletterSlug}`,
    expect: ['ada', 'grace', 'alan', 'katherine'],
  },
];

/**
 * Code inside Ghost reads a segment's members, and asks which members it selects, through the
 * segments service. Neither read has an API route, so these call the service. Both select the
 * members the members list shows for the segment.
 */
describe('Reading the members of a segment', function () {
  let agent: Agent;
  let knex: Knex;
  let site: Site;
  /** The id of each member the suite adds. */
  const ids = new Map<Name, string>();

  const service = () => segments.default.service;
  const memberId = (name: Name) => ids.get(name) ?? assert.fail(`${name} was not added`);
  const nameOf = (id: string) =>
    [...ids].find(([, added]) => added === id)?.[0] ?? assert.fail(`${id} was not added`);

  /** Adds a segment through the API, and returns its id and slug. */
  async function addSegment(name: string, filter: string) {
    const { body } = await agent
      .post('segments/')
      .body({ segments: [{ name, filter }] })
      .expectStatus(201);
    const [segment] = body.segments;
    return { id: SegmentId.parse(segment.id), slug: String(segment.slug) };
  }

  /** Stores a segment as the table holds it, without the checks a save makes, and returns its id. */
  async function storeSegment(name: string, filter: string) {
    const id = SegmentId.parse(new ObjectID().toHexString());
    await knex('segments').insert({
      id,
      name,
      slug: name.toLowerCase(),
      filter,
      sort_order: 99,
      created_at: new Date(),
      updated_at: new Date(),
    });
    return id;
  }

  /** The ids of the members `filter` selects on the members list, sorted. */
  async function membersList(filter: string): Promise<string[]> {
    const { body } = await agent
      .get(`members/?filter=${encodeURIComponent(filter)}&limit=all`)
      .expectStatus(200);
    return body.members.map((member: { id: string }) => member.id).sort();
  }

  /** How many members `filter` selects, from a page of one on the members list. */
  async function membersCount(filter: string): Promise<number> {
    const { body } = await agent
      .get(`members/?filter=${encodeURIComponent(filter)}&limit=1`)
      .expectStatus(200);
    return body.meta.pagination.total;
  }

  beforeAll(async function () {
    agent = await agentProvider.getAdminAPIAgent();
    await fixtureManager.init('users');
    await agent.loginAsOwner();
    knex = models.Base.knex;

    const { body: newsletters } = await agent
      .post('newsletters/')
      .body({ newsletters: [{ name: 'Segment members' }] })
      .expectStatus(201);
    const newsletter = newsletters.newsletters[0];
    await agent
      .post('members/metafields/custom/')
      .body({ members_metafields: [{ name: 'Company', type: 'short_text' }] })
      .expectStatus(201);

    const members: Record<Name, Record<string, unknown>> = {
      ada: {
        labels: ['VIP'],
        newsletters: [{ id: newsletter.id }],
        metafields: { custom: { company: 'Ghost' } },
      },
      grace: {
        labels: ['VIP', 'Founder'],
        newsletters: [{ id: newsletter.id }],
        metafields: { custom: { company: 'Acme' } },
      },
      alan: { labels: ['Founder'], newsletters: [] },
      linus: { newsletters: [] },
      katherine: { labels: ['Lapsed'], newsletters: [{ id: newsletter.id }] },
    };
    for (const name of NAMES) {
      const { body } = await agent
        .post('members/')
        .body({ members: [{ email: emailOf(name), name, ...members[name] }] })
        .expectStatus(201);
      ids.set(name, body.members[0].id);
    }
    await knex('members')
      .whereIn('id', [memberId('grace'), memberId('alan')])
      .update({ status: 'paid' });

    site = { newsletterSlug: newsletter.slug };
  });

  beforeEach(function () {
    // The members list names a segment only while the flag is on
    mockManager.mockLabsEnabled('memberSegments');
  });

  afterEach(function () {
    mockManager.restore();
  });

  afterAll(async function () {
    await knex('segments').del();
  });

  for (const { kind, filter, expect } of SEGMENTS) {
    it(`selects the members the members list shows for a segment on ${kind}`, async function () {
      const { id, slug } = await addSegment(`On ${kind}`, filter(site));
      const listed = await membersList(`segment:${slug}`);

      const { segment, memberIds } = await service().members(id);
      const read = [...memberIds].sort();

      assert.equal(segment.filter, filter(site));
      assert.deepEqual(read, listed);
      assert.deepEqual(read.map(nameOf).sort(), [...expect].sort());

      const everyone = NAMES.map(memberId);
      assert.deepEqual(await service().membersAmong(id, everyone), new Set(read));
      for (const member of everyone) {
        const selected = read.includes(member);
        assert.equal(await service().hasMember(id, member), selected);
        // The members list answers the same question for one member
        assert.equal(await membersCount(`id:'${member}'+segment:${slug}`), selected ? 1 : 0);
      }
    });
  }

  it("reads a segment's members while the memberSegments flag is off", async function () {
    const { id } = await addSegment('VIP, flag off', 'label:[vip]');
    mockManager.mockLabsDisabled('memberSegments');

    const { memberIds } = await service().members(id);
    assert.deepEqual(memberIds.map(nameOf).sort(), ['ada', 'grace']);
    assert.equal(await service().hasMember(id, memberId('ada')), true);
  });

  it('fails for an id no segment has', async function () {
    const unknown = SegmentId.parse(new ObjectID().toHexString());

    await assert.rejects(service().members(unknown), SegmentNotFoundError);
    await assert.rejects(service().hasMember(unknown, memberId('ada')), SegmentNotFoundError);
  });

  it('fails for a stored segment whose filter can no longer be saved, with the save error naming the segment', async function () {
    const { slug } = await addSegment('VIP, named', 'label:[vip]');
    const unparseable = await storeSegment('Unparseable', 'label:[vip');
    const nested = await storeSegment('Nested', `segment:${slug}`);

    for (const [id, stored, message] of [
      [unparseable, 'unparseable', "A segment's filter is not valid NQL."],
      [nested, 'nested', "A segment's filter cannot name another segment."],
    ] as const) {
      const rejection = { statusCode: 422, message, context: `Segment: ${stored}` };
      await assert.rejects(service().members(id), rejection);
      await assert.rejects(service().hasMember(id, memberId('ada')), rejection);
    }
  });
});
