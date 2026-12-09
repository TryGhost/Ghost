import assert from 'node:assert/strict';
import { z } from 'zod';
import { NamespaceSchema } from '@tryghost/metafield-types/identity';
import { registerShop } from '../../utils/metafield-namespaces';

const {
  agentProvider,
  fixtureManager,
  mockManager,
  hostLimits,
} = require('../../utils/e2e-framework');
const metafields: typeof import('../../../core/server/services/members-metafields') = require('../../../core/server/services/members-metafields');
const {
  holdsAsInternal,
}: typeof import('../../../core/server/auth/policy/capabilities') = require('../../../core/server/auth/policy/capabilities');

const MEMBER_EMAIL = 'member@example.com';
const SHOE_SIZE = 'Shoe size';

interface Agent {
  get: (_url: string) => any;
  put: (_url: string) => any;
  post: (_url: string) => any;
  delete: (_url: string) => any;
}

interface MembersAgent extends Agent {
  loginAs: (_email: string) => Promise<void>;
  duplicate: () => MembersAgent;
}

interface AdminAgent extends Agent {
  loginAsOwner: () => Promise<void>;
}

// The extra fields a publisher defines about their members used to be staff-only. A
// member can now read and change their own, through the two endpoints that hand them
// their own payload, which is what these cover. Other member-facing surfaces
// (newsletter preferences, theme member data, the comments author shape) build their
// responses from their own field lists and still do not carry these.
//
// Everything here is set up and checked through an API: the publisher's side through
// the Admin API, the member's through the members API. Nothing reads or writes a
// table, so none of this is pinned to how the fields happen to be stored, except the
// fields in an app's namespace, which no API can define yet.
describe('Member Custom Fields Members API', function () {
  let adminAgent: AdminAgent;
  let membersAgent: MembersAgent;
  let memberId: string;
  let fieldKey: string;

  /** Every field this suite defined, so cleanup can undo its own work and no more. */
  const defined = new Set<string>();

  // Opens the field to members unless told otherwise. The API creates fields closed,
  // so the tests that want a closed one ask for it explicitly.
  async function defineField(
    name: string,
    {
      type = 'short_text',
      access = 'write',
      settings,
    }: { type?: string; access?: string; settings?: unknown } = {},
  ): Promise<string> {
    const { body } = await adminAgent
      .post('members/metafields/custom/')
      .body({ members_metafields: [{ name, type, settings, access: { member: access } }] })
      .expectStatus(201);
    const { key } = body.members_metafields[0];
    defined.add(key);
    return key;
  }

  async function setAccess(key: string, access: string): Promise<void> {
    await adminAgent
      .put(`members/metafields/custom/${key}/`)
      .body({ members_metafields: [{ access: { member: access } }] })
      .expectStatus(200);
  }

  async function archiveField(key: string): Promise<void> {
    await adminAgent
      .put(`members/metafields/custom/${key}/`)
      .body({ members_metafields: [{ status: 'archived' }] })
      .expectStatus(200);
  }

  /**
   * Undo the definitions this suite made, through the API that made them.
   *
   * Whether a member payload carries these fields at all follows from the site
   * defining any, so a definition left behind changes the shape of member
   * responses for every test that runs after it.
   *
   * Only the ones defined here. Test files share a worker, and so a database, so
   * removing every field a site has would take another suite's fixtures with it.
   */
  async function removeFieldsDefinedHere(): Promise<void> {
    const { body } = await adminAgent
      .get('members/metafields/custom/?filter=status:[active,archived]')
      .expectStatus(200);

    const mine = body.members_metafields.filter((field: { key: string }) => defined.has(field.key));

    for (const field of mine) {
      // Only an archived field can be deleted, and deleting one takes the answers
      // members gave for it along with it.
      if (field.status !== 'archived') {
        await archiveField(field.key);
      }
      await adminAgent.delete(`members/metafields/custom/${field.key}/`).expectStatus(204);
      defined.delete(field.key);
    }
  }

  /** What the member looks like to staff, which is the second opinion on every write. */
  async function readMemberAsStaff() {
    const { body } = await adminAgent.get(`members/${memberId}/`).expectStatus(200);
    return body.members[0];
  }

  async function setValuesAsStaff(values: Record<string, unknown>): Promise<void> {
    await adminAgent
      .put(`members/${memberId}/`)
      .body({ members: [{ metafields: { custom: values } }] })
      .expectStatus(200);
  }

  beforeAll(async function () {
    ({ adminAgent, membersAgent } = await agentProvider.getAgentsForMembers());
    await fixtureManager.init('newsletters', 'members:newsletters');
    await adminAgent.loginAsOwner();
    await membersAgent.loginAs(MEMBER_EMAIL);

    const { body } = await adminAgent
      .get(`members/?filter=email:'${MEMBER_EMAIL}'`)
      .expectStatus(200);
    assert.equal(body.members.length, 1, `exactly one member holds ${MEMBER_EMAIL}`);
    memberId = body.members[0].id;
  });

  afterAll(function () {
    mockManager.restore();
  });

  beforeEach(async function () {
    fieldKey = await defineField(SHOE_SIZE);
    await setValuesAsStaff({ [fieldKey]: '9' });
  });

  afterEach(async function () {
    await removeFieldsDefinedHere();
  });

  it('offers a member the fields there are to fill in', async function () {
    // A second field, so this is a list rather than a single value that happens to
    // be right, and so the order it comes back in means something.
    const colourKey = await defineField('Favourite colour');

    const { body } = await membersAgent.get('/api/member/metafields/custom/').expectStatus(200);

    assert.deepEqual(
      body.members_metafields.map((field: { key: string }) => field.key),
      [fieldKey, colourKey],
      'every field the publisher defined, in the order they defined them',
    );

    const [field] = body.members_metafields;
    assert.equal(field.name, SHOE_SIZE);
    assert.equal(field.type, 'short_text');
    assert.equal(field.namespace, 'custom');

    // No database id: a field is addressed by its namespace and key, and neither
    // is reissued once minted.
    assert.equal(Object.hasOwn(field, 'id'), false);
  });

  it('says nothing about a field the publisher has archived', async function () {
    // A field a member once answered, which the publisher has since retired. The
    // answer stays on the record; what changes is that the member is no longer
    // asked about it and no longer told what they said.
    const retiredKey = await defineField('Former employer');
    await setValuesAsStaff({ [retiredKey]: 'Acme' });
    await archiveField(retiredKey);

    const { body: offered } = await membersAgent
      .get('/api/member/metafields/custom/')
      .expectStatus(200);
    const offeredKeys = offered.members_metafields.map((field: { key: string }) => field.key);
    assert.deepEqual(offeredKeys, [fieldKey], 'only the field still in use is offered');

    const { body: account } = await membersAgent.get('/api/member/').expectStatus(200);
    assert.deepEqual(
      account.metafields,
      { custom: { [fieldKey]: '9' } },
      'and the answer they gave for the archived one is not handed back',
    );
  });

  // While the host switches custom fields off, every field and every answer is kept, and
  // they all read as archived until the host switches them back on.
  describe('while the host switches custom fields off', function () {
    beforeEach(async function () {
      await hostLimits.setHostLimits({ limitCustomFields: { disabled: true } });
    });

    // Before the outer cleanup, which archives and deletes fields: the limit refuses both.
    afterEach(async function () {
      await hostLimits.restoreHostLimits();
    });

    it('offers a member no fields and hands back none of their answers', async function () {
      const { body: offered } = await membersAgent
        .get('/api/member/metafields/custom/')
        .expectStatus(200);
      assert.deepEqual(offered.members_metafields, []);

      const { body: account } = await membersAgent.get('/api/member/').expectStatus(200);
      assert.equal(account.metafields?.custom?.[fieldKey], undefined);
    });

    it('refuses a member writing to a field, and keeps the answer they gave', async function () {
      const { body } = await membersAgent
        .put('/api/member/')
        .body({ metafields: { custom: { [fieldKey]: '12' } } })
        .expectStatus(422);
      assert.equal(body.errors[0].property, `metafields.custom.${fieldKey}`);

      await hostLimits.restoreHostLimits();
      const { body: account } = await membersAgent.get('/api/member/').expectStatus(200);
      assert.deepEqual(account.metafields, { custom: { [fieldKey]: '9' } });
    });
  });

  it('will not name the fields to someone who is not signed in', async function () {
    // Which fields a publisher collects is their configuration, not something the
    // site announces. A fresh agent rather than this suite's, which is signed in.
    const signedOut = membersAgent.duplicate();

    const { statusCode, body } = await signedOut.get('/api/member/metafields/custom/');

    assert.equal(statusCode, 401);
    assert.match(body.errors[0].message, /you must be signed in/i);

    // The status alone would pass a response that refused and listed them anyway,
    // which is the disclosure this is here to prevent.
    assert.equal(Object.hasOwn(body, 'members_metafields'), false);
    const refusal = JSON.stringify(body);
    assert.ok(!refusal.includes(fieldKey), 'the key of a defined field is not named');
    assert.ok(!refusal.includes(SHOE_SIZE), 'nor the name the publisher gave it');
  });

  it('returns a member the values they hold', async function () {
    const { body } = await membersAgent.get('/api/member/').expectStatus(200);

    // Namespaced, the same way staff are given them, so a client reads one shape
    // whichever side of Ghost it is talking to.
    assert.deepEqual(body.metafields, { custom: { [fieldKey]: '9' } });
  });

  it('writes the values a member sends about themselves', async function () {
    const { body } = await membersAgent
      .put('/api/member/')
      .body({ name: 'Renamed', metafields: { custom: { [fieldKey]: '12' } } })
      .expectStatus(200);

    assert.equal(body.name, 'Renamed');
    assert.equal(body.metafields.custom[fieldKey], '12');

    // Read back through the Admin API, because the value being in the response is
    // only half the claim: staff and the member are looking at one stored answer,
    // not at two that could drift. '12' rather than the '9' it started as, so a
    // write that did nothing could not pass this.
    const stored = await readMemberAsStaff();
    assert.equal(stored.name, 'Renamed');
    assert.equal(stored.metafields.custom[fieldKey], '12');
  });

  it('writes the options a member picks from a list, read back in the field’s order', async function () {
    const key = await defineField('Favourite animals', {
      type: 'list',
      settings: { options: ['Dog', 'Cat'], multiple: true },
    });

    const { body } = await membersAgent
      .put('/api/member/')
      .body({ metafields: { custom: { [key]: ['Cat', 'Dog'] } } })
      .expectStatus(200);

    assert.deepEqual(body.metafields.custom[key], ['Dog', 'Cat']);
    assert.deepEqual((await readMemberAsStaff()).metafields.custom[key], ['Dog', 'Cat']);
  });

  it('refuses a member picking more than one option where the field takes one', async function () {
    const key = await defineField('Favourite animal', {
      type: 'list',
      settings: { options: ['Dog', 'Cat'], multiple: false },
    });

    const { body } = await membersAgent
      .put('/api/member/')
      .body({ metafields: { custom: { [key]: ['Cat', 'Dog'] } } })
      .expectStatus(422);

    assert.equal(body.errors[0].message, 'Choose one option.');
    assert.equal((await readMemberAsStaff()).metafields?.custom?.[key], undefined);
  });

  // Portal validates only a phone number's characters: it sends what the member typed and shows
  // the server's error under the input the error names.
  it('keeps the phone number a member writes in international form', async function () {
    const key = await defineField('Mobile', { type: 'phone' });

    const { body } = await membersAgent
      .put('/api/member/')
      .body({ metafields: { custom: { [key]: '+44 20 7946 0000' } } })
      .expectStatus(200);

    assert.equal(body.metafields.custom[key], '+442079460000');
  });

  it('refuses a phone number without its country code, naming the field', async function () {
    const key = await defineField('Mobile', { type: 'phone' });

    const { body } = await membersAgent
      .put('/api/member/')
      .body({ metafields: { custom: { [key]: '020 7946 0000' } } })
      .expectStatus(422);

    assert.equal(body.errors[0].property, `metafields.custom.${key}`);
    assert.equal(
      body.errors[0].message,
      'Enter the phone number with its country code, starting with +, like +44 20 7946 0000.',
    );
    assert.equal((await readMemberAsStaff()).metafields?.custom?.[key], undefined);
  });

  // Portal sends a number with the calling code of the country picked beside it, so the server's
  // error is the only place a member learns what that country's numbers look like.
  it('rejects a phone number too short for its country with an example from that country', async function () {
    const key = await defineField('Mobile', { type: 'phone' });

    const { body } = await membersAgent
      .put('/api/member/')
      .body({ metafields: { custom: { [key]: '+55 11 9612' } } })
      .expectStatus(422);

    assert.equal(body.errors[0].property, `metafields.custom.${key}`);
    assert.equal(
      body.errors[0].message,
      'This phone number is too short. Enter one like +55 11 96123 4567.',
    );
  });

  describe('webhooks', function () {
    const url = 'https://test-webhook-receiver.com/member-edited/';
    // The mock receiver is untyped; this is the shape these tests use.
    interface MemberValues {
      metafields: { custom: Record<string, unknown> };
    }
    interface WebhookReceiver {
      mock: (url: string) => Promise<void>;
      receivedRequest: () => Promise<void>;
      body: {
        body: { member: { current: MemberValues & { name: string }; previous: MemberValues } };
      };
    }

    let receiver: WebhookReceiver;
    let integrationId: string;
    let webhookId: string;

    beforeEach(async function () {
      receiver = mockManager.mockWebhookRequests();
      await receiver.mock(url);

      const { body: integrations } = await adminAgent
        .post('integrations/')
        .body({ integrations: [{ name: 'Member edited receiver' }] })
        .expectStatus(201);
      integrationId = integrations.integrations[0].id;

      const { body: webhooks } = await adminAgent
        .post('webhooks/')
        .body({
          webhooks: [{ event: 'member.edited', target_url: url, integration_id: integrationId }],
        })
        .expectStatus(201);
      webhookId = webhooks.webhooks[0].id;
    });

    // Remove the subscription so later tests' edits aren't delivered.
    afterEach(async function () {
      await adminAgent.delete(`webhooks/${webhookId}/`).expectStatus(204);
      await adminAgent.delete(`integrations/${integrationId}/`).expectStatus(204);
    });

    function delivered() {
      return receiver.body.body.member;
    }

    it('tells a subscriber when a member changes only their own values', async function () {
      await membersAgent
        .put('/api/member/')
        .body({ metafields: { custom: { [fieldKey]: '12' } } })
        .expectStatus(200);
      await receiver.receivedRequest();

      assert.deepEqual(delivered().current.metafields.custom, { [fieldKey]: '12' });
      assert.deepEqual(delivered().previous.metafields.custom, { [fieldKey]: '9' });
    });

    it('tells a subscriber the options a member picked, by their names', async function () {
      const key = await defineField('Favourite animals', {
        type: 'list',
        settings: { options: ['Dog', 'Cat'], multiple: true },
      });

      await membersAgent
        .put('/api/member/')
        .body({ metafields: { custom: { [key]: ['Cat'] } } })
        .expectStatus(200);
      await receiver.receivedRequest();

      assert.deepEqual(delivered().current.metafields.custom[key], ['Cat']);
    });

    it('tells a subscriber the new value when a member changes their name with it', async function () {
      await membersAgent
        .put('/api/member/')
        .body({ name: 'Renamed again', metafields: { custom: { [fieldKey]: '12' } } })
        .expectStatus(200);
      await receiver.receivedRequest();

      assert.equal(delivered().current.name, 'Renamed again');
      assert.deepEqual(delivered().current.metafields.custom, { [fieldKey]: '12' });
      assert.deepEqual(delivered().previous.metafields.custom, { [fieldKey]: '9' });
    });
  });

  it('refuses a field nobody has defined, and changes nothing', async function () {
    const before = await readMemberAsStaff();
    assert.notEqual(before.name, 'Not renamed', 'the name is not already what this sets it to');

    const { body } = await membersAgent
      .put('/api/member/')
      .body({
        name: 'Not renamed',
        metafields: {
          custom: {
            // A field that does exist, named first. A handler that wrote each value
            // as it resolved it would already have written this one by the time it
            // reached the unknown field below, so without it the whole-request part
            // of the claim would not be exercised at all.
            [fieldKey]: '12',
            nothing_by_this_name: 'x',
          },
        },
      })
      .expectStatus(422);

    // Refused rather than ignored, unlike an unrecognised key at the top level: a
    // named field that does not exist means the client believes something false.
    // The reason reaches the member's client, which is what lets it name the field
    // that was wrong rather than only saying that something was.
    const [error] = body.errors;
    assert.equal(error.message, 'Unknown custom field: custom.nothing_by_this_name');
    assert.equal(error.property, 'metafields.custom.nothing_by_this_name');

    // Nothing the request named was applied: not the good field beside the bad one,
    // and not the name sent alongside both. The values are resolved before the
    // member is touched, so one bad field costs the whole request rather than
    // leaving a member renamed and their answers half-written.
    const after = await readMemberAsStaff();
    assert.equal(after.name, before.name);
    assert.equal(after.metafields.custom[fieldKey], '9', 'the defined field kept its value');
  });

  describe('the member activity feed', function () {
    /** The entries staff see for this member's own field changes, newest first. */
    async function fieldChangesInActivityFeed() {
      const filter = encodeURIComponent(`data.member_id:'${memberId}'+type:metafield_change_event`);
      // Every test here starts with a staff write, so the entries outgrow the default page.
      const { body } = await adminAgent
        .get(`members/events/?filter=${filter}&limit=1000`)
        .expectStatus(200);
      return body.events;
    }

    it('shows staff which fields a member changed, and nothing of what they hold', async function () {
      const addressKey = await defineField('Home address', { type: 'address' });
      const before = await fieldChangesInActivityFeed();

      await membersAgent
        .put('/api/member/')
        .body({
          metafields: {
            custom: { [fieldKey]: '12', [addressKey]: { line1: '1 Secret Lane' } },
          },
        })
        .expectStatus(200);

      const events = await fieldChangesInActivityFeed();
      assert.equal(events.length, before.length + 1, 'one entry for one write');

      const [event] = events;
      assert.equal(event.data.member.id, memberId);
      // The member as the feed shows them: who they are and their avatar, nothing more.
      assert.deepEqual(Object.keys(event.data.member).sort(), [
        'avatar_image',
        'email',
        'id',
        'name',
        'uuid',
      ]);
      assert.equal(event.data.member.email, MEMBER_EMAIL);
      assert.equal(event.data.written_by_type, 'member', 'the member made the change themselves');
      assert.equal(event.data.source, 'portal', 'from their own account');
      assert.deepEqual(
        event.data.metafields.map((field: { name: string }) => field.name),
        [SHOE_SIZE, 'Home address'],
      );

      const entry = JSON.stringify(event);
      assert.ok(!entry.includes('1 Secret Lane'), 'the value is not repeated in the feed');
      assert.ok(!entry.includes('"12"'), 'for any field');
    });

    it('places an entry in time like every other event', async function () {
      await membersAgent
        .put('/api/member/')
        .body({ metafields: { custom: { [fieldKey]: '11' } } })
        .expectStatus(200);

      const [event] = await fieldChangesInActivityFeed();
      const createdAt = Date.parse(event.data.created_at);
      assert.ok(Math.abs(Date.now() - createdAt) < 60_000, 'stamped with when it happened');

      // The feed pages through time with these filters, so an entry that sorts wrongly
      // against them turns up on the wrong page, or on every page.
      const since = async (operator: string) => {
        const filter = encodeURIComponent(
          `data.member_id:'${memberId}'+type:metafield_change_event+data.created_at:${operator}'2020-01-01 00:00:00'`,
        );
        const { body } = await adminAgent.get(`members/events/?filter=${filter}`).expectStatus(200);
        return body.events.map((entry: { data: { id: string } }) => entry.data.id);
      };
      assert.ok((await since('>')).includes(event.data.id), 'after a date long past');
      assert.ok(!(await since('<')).includes(event.data.id), 'and not before it');
    });

    it('keeps naming a field after the publisher deletes it', async function () {
      const retiredKey = await defineField('Former employer');
      await membersAgent
        .put('/api/member/')
        .body({ metafields: { custom: { [retiredKey]: 'Acme' } } })
        .expectStatus(200);

      await archiveField(retiredKey);
      await adminAgent.delete(`members/metafields/custom/${retiredKey}/`).expectStatus(204);
      defined.delete(retiredKey);

      const [event] = await fieldChangesInActivityFeed();
      assert.deepEqual(event.data.metafields, [
        { namespace: 'custom', key: retiredKey, name: 'Former employer' },
      ]);
    });

    it('shows staff a change staff made, and that it was made in Admin', async function () {
      const before = await fieldChangesInActivityFeed();

      await setValuesAsStaff({ [fieldKey]: '10' });

      const events = await fieldChangesInActivityFeed();
      assert.equal(events.length, before.length + 1, 'one entry for one write');
      const [event] = events;
      assert.equal(event.data.written_by_type, 'user', 'a member of staff made the change');
      assert.equal(event.data.source, 'admin');
      assert.deepEqual(
        event.data.metafields.map((field: { name: string }) => field.name),
        [SHOE_SIZE],
      );
    });

    it('records nothing for a change that names no fields, or one that is refused', async function () {
      const before = await fieldChangesInActivityFeed();

      await membersAgent.put('/api/member/').body({ name: 'Only renamed' }).expectStatus(200);
      await membersAgent
        .put('/api/member/')
        .body({ metafields: { custom: {} } })
        .expectStatus(200);
      // Refused, so nothing changed and nothing is reported as having changed.
      await membersAgent
        .put('/api/member/')
        .body({ metafields: { custom: { [fieldKey]: 'x'.repeat(256) } } })
        .expectStatus(422);

      const after = await fieldChangesInActivityFeed();
      assert.equal(after.length, before.length);
    });
  });

  // No API defines a field outside `custom` yet, so these are written to the table, as an app's
  // would be. A member reaches each field in an app's namespace the way they reach a custom field:
  // by the field's member access.
  describe("fields in an app's namespace", function () {
    const { knex } = require('../../../core/server/data/db');
    let unregisterShop: () => void;

    const defineInShop = (id: string, key: string, memberAccess: string) =>
      knex('members_metafields').insert({
        id,
        namespace: 'shop',
        key,
        name: key,
        type: 'short_text',
        member_access: memberAccess,
        created_at: new Date(),
      });

    beforeEach(async function () {
      unregisterShop = registerShop();
      await defineInShop('6600000000000000000000c1', 'loyalty_tier', 'read');
      await defineInShop('6600000000000000000000c2', 'credit_limit', 'none');
      await defineInShop('6600000000000000000000c3', 'nickname', 'write');
      await adminAgent
        .put(`members/${memberId}/`)
        .body({
          members: [
            { metafields: { shop: { loyalty_tier: 'Gold', credit_limit: '500', nickname: 'Al' } } },
          ],
        })
        .expectStatus(200);
    });

    afterEach(async function () {
      unregisterShop();
      // Deleting the fields takes the member's values with them.
      await knex('members_metafields').where('namespace', 'shop').del();
    });

    it('shows a member the values their fields open to them, and nothing of the rest', async function () {
      const { body } = await membersAgent.get('/api/member/').expectStatus(200);
      assert.deepEqual(body.metafields.shop, { loyalty_tier: 'Gold', nickname: 'Al' });
    });

    it('lets a member write only the fields open to their writes', async function () {
      await membersAgent
        .put('/api/member/')
        .body({ metafields: { shop: { nickname: 'Ally' } } })
        .expectStatus(200);

      const { body } = await membersAgent
        .put('/api/member/')
        .body({ metafields: { shop: { loyalty_tier: 'Platinum' } } })
        .expectStatus(422);
      assert.equal(body.errors[0].message, 'Cannot set custom field: shop.loyalty_tier');

      const stored = await readMemberAsStaff();
      assert.equal(stored.metafields.shop.nickname, 'Ally');
      assert.equal(stored.metafields.shop.loyalty_tier, 'Gold');
    });

    it('shows a member nothing once nobody has the namespace registered', async function () {
      // As uninstalling the app that owns it will. Its fields and values stay stored.
      unregisterShop();
      unregisterShop = () => {};

      const { body } = await membersAgent.get('/api/member/').expectStatus(200);
      assert.equal(body.metafields?.shop, undefined);
      const { body: refused } = await membersAgent
        .put('/api/member/')
        .body({ metafields: { shop: { nickname: 'Ally' } } })
        .expectStatus(422);
      assert.equal(refused.errors[0].message, 'Unknown custom field: shop.nickname');
    });
  });

  describe('a namespace members cannot see', function () {
    const { knex } = require('../../../core/server/data/db');
    const VAULT = NamespaceSchema.parse('vault');
    let unregisterVault: () => void;

    beforeEach(async function () {
      const { namespaces, definitions } = metafields.booted();
      namespaces.register({
        namespace: VAULT,
        limits: [],
        policy: [
          { holds: 'member_custom_field:edit', level: 'manage' },
          { holds: 'member:browse', level: 'read' },
        ],
        fieldDefaults: [{ holds: 'member:edit', level: 'write' }],
      });
      unregisterVault = () => namespaces.unregister(VAULT);
      await definitions.add(holdsAsInternal, { actor: null }, VAULT, [
        { name: 'Secret', type: 'short_text', access: { member: 'write' } },
      ]);
      await adminAgent
        .put(`members/${memberId}/`)
        .body({ members: [{ metafields: { vault: { secret: 'Swordfish' } } }] })
        .expectStatus(200);
    });

    afterEach(async function () {
      unregisterVault();
      await knex('members_metafields').where('namespace', VAULT).del();
    });

    it('answers a member as if nobody had registered it, even for a field open to members', async function () {
      const { body } = await membersAgent.get('/api/member/').expectStatus(200);
      assert.equal(body.metafields?.vault, undefined);
      assert.ok(!JSON.stringify(body).includes('Swordfish'));
      const { body: offered } = await membersAgent
        .get('/api/member/metafields/vault/')
        .expectStatus(200);
      assert.deepEqual(offered.members_metafields, []);

      const refusals = [];
      for (const namespace of ['vault', 'nowhere']) {
        const { body: refused } = await membersAgent
          .put('/api/member/')
          .body({ metafields: { [namespace]: { secret: 'x' } } })
          .expectStatus(422);
        refusals.push(refused.errors[0]);
      }
      const [hidden, unregistered] = refusals;
      assert.equal(hidden.message, 'Unknown custom field: vault.secret');
      assert.equal(unregistered.message, 'Unknown custom field: nowhere.secret');
      assert.equal(hidden.type, unregistered.type);

      const stored = await readMemberAsStaff();
      assert.equal(stored.metafields.vault.secret, 'Swordfish');
    });
  });

  describe('what a publisher has kept to themselves', function () {
    it('gives a member nothing of a field until it opens to them, then lets them read and write it', async function () {
      const laterKey = await defineField('Referral code', { access: 'none' });
      await setValuesAsStaff({ [laterKey]: 'GHOST10' });

      const { body: closed } = await membersAgent.get('/api/member/').expectStatus(200);
      assert.equal(Object.hasOwn(closed.metafields.custom, laterKey), false);
      const { body: refused } = await membersAgent
        .put('/api/member/')
        .body({ metafields: { custom: { [laterKey]: 'MINE' } } })
        .expectStatus(422);
      assert.equal(refused.errors[0].message, `Unknown custom field: custom.${laterKey}`);

      await setAccess(laterKey, 'write');

      const { body: opened } = await membersAgent.get('/api/member/').expectStatus(200);
      assert.equal(opened.metafields.custom[laterKey], 'GHOST10');
      await membersAgent
        .put('/api/member/')
        .body({ metafields: { custom: { [laterKey]: 'MINE' } } })
        .expectStatus(200);
      const stored = await readMemberAsStaff();
      assert.equal(stored.metafields.custom[laterKey], 'MINE');
    });

    it('says nothing at all about a field the member may not see', async function () {
      const privateKey = await defineField('Internal note', { access: 'none' });
      await setValuesAsStaff({ [privateKey]: 'Difficult on the phone' });

      const { body: offered } = await membersAgent
        .get('/api/member/metafields/custom/')
        .expectStatus(200);
      assert.deepEqual(
        offered.members_metafields.map((field: { key: string }) => field.key),
        [fieldKey],
        'the closed field is not among the fields there are to fill in',
      );

      const { body: account } = await membersAgent.get('/api/member/').expectStatus(200);
      assert.deepEqual(
        account.metafields,
        { custom: { [fieldKey]: '9' } },
        'nor is what staff put in it',
      );

      const seen = JSON.stringify(offered) + JSON.stringify(account);
      assert.ok(!seen.includes(privateKey), 'the key is not named');
      assert.ok(!seen.includes('Internal note'), 'nor the name the publisher gave it');
      assert.ok(!seen.includes('Difficult on the phone'), 'nor what it holds');
    });

    it('answers a write to a closed field exactly as it answers a write to no field', async function () {
      const privateKey = await defineField('Internal note', { access: 'none' });

      const refusals = [];
      for (const key of [privateKey, 'nothing_by_this_name']) {
        const { body } = await membersAgent
          .put('/api/member/')
          .body({ metafields: { custom: { [key]: 'x' } } })
          .expectStatus(422);
        refusals.push(body.errors[0]);
      }

      const [closed, undefined_] = refusals;
      // Any difference between these two is a way to ask a site which fields it holds.
      assert.equal(closed.message, `Unknown custom field: custom.${privateKey}`);
      assert.equal(undefined_.message, 'Unknown custom field: custom.nothing_by_this_name');
      assert.equal(closed.type, undefined_.type);
      assert.equal(closed.property, `metafields.custom.${privateKey}`);
      assert.equal(undefined_.property, 'metafields.custom.nothing_by_this_name');

      const stored = await readMemberAsStaff();
      assert.equal(Object.hasOwn(stored.metafields.custom, privateKey), false);
    });

    // A member's request body keys reach a plain object on the way to being resolved,
    // and a key naming something every object inherits reads back as present when it
    // was never set. These are refused like any other unknown field today only because
    // the namespace makes the key a compound one; if the bare form ever becomes
    // addressable, this is what should fail first.
    it('refuses a key naming an inherited property, and stores nothing', async function () {
      for (const hostile of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
        const { body } = await membersAgent
          .put('/api/member/')
          .body({ metafields: { custom: { [hostile]: 'x' } } })
          .expectStatus(422);
        assert.equal(body.errors[0].message, `Unknown custom field: custom.${hostile}`);
      }

      // Namespaces are data too, so the same key can arrive one level up. Built by
      // parsing rather than as a literal: `{__proto__: …}` in source sets the
      // prototype instead of creating a key, so it would serialise to `{}` and this
      // would assert nothing.
      await membersAgent
        .put('/api/member/')
        .body({ metafields: JSON.parse('{"__proto__": {"anything": "x"}}') })
        .expectStatus(422);

      const stored = await readMemberAsStaff();
      assert.deepEqual(stored.metafields.custom, { [fieldKey]: '9' }, 'nothing else was written');
      assert.equal('anything' in {}, false, 'and nothing leaked onto Object');
    });

    // A write names several values, and a composite is several again. Refusing at the
    // first would have someone correcting one part per round trip to find out what was
    // wrong with the rest, so every refusal is reported from one attempt.
    it('reports every value it refuses, not only the first', async function () {
      const addressKey = await defineField('Shipping address', { type: 'address' });
      const tooLong = 'x'.repeat(256);

      const { body } = await membersAgent
        .put('/api/member/')
        .body({
          metafields: {
            custom: {
              [addressKey]: { line1: tooLong, line2: tooLong, country: 'nope' },
              [fieldKey]: tooLong,
            },
          },
        })
        .expectStatus(422);

      // The first still fills the error itself, so a client reading only that sees
      // exactly what it saw before.
      const [error] = body.errors;
      assert.equal(error.property, `metafields.custom.${addressKey}.line1`);

      // And the whole set rides alongside, each naming the value it belongs to.
      const refused = z
        .array(z.object({ property: z.string() }))
        .parse(error.details)
        .map((detail) => detail.property);
      assert.deepEqual(refused.sort(), [
        `metafields.custom.${addressKey}.country`,
        `metafields.custom.${addressKey}.line1`,
        `metafields.custom.${addressKey}.line2`,
        `metafields.custom.${fieldKey}`,
      ]);

      const stored = await readMemberAsStaff();
      assert.deepEqual(stored.metafields.custom, { [fieldKey]: '9' }, 'and nothing was written');
    });

    // One refusal keeps the shape it has always had, rather than growing a list of one.
    it('leaves details empty when only one value is refused', async function () {
      const { body } = await membersAgent
        .put('/api/member/')
        .body({ metafields: { custom: { [fieldKey]: 'x'.repeat(256) } } })
        .expectStatus(422);

      assert.equal(body.errors[0].property, `metafields.custom.${fieldKey}`);
      assert.equal(body.errors[0].details, null);
    });

    it('will not let a member change a field they may only read', async function () {
      const readOnlyKey = await defineField('Membership number', { access: 'read' });
      await setValuesAsStaff({ [readOnlyKey]: 'M-001' });

      const { body: account } = await membersAgent.get('/api/member/').expectStatus(200);
      assert.equal(account.metafields.custom[readOnlyKey], 'M-001', 'they are shown it');

      const { body: offered } = await membersAgent
        .get('/api/member/metafields/custom/')
        .expectStatus(200);
      const offeredField = offered.members_metafields.find(
        (field: { key: string }) => field.key === readOnlyKey,
      );
      assert.deepEqual(
        offeredField.access,
        { member: 'read' },
        'and told they may not change it, so a client can render it as such',
      );

      const { body } = await membersAgent
        .put('/api/member/')
        .body({ metafields: { custom: { [readOnlyKey]: 'M-999' } } })
        .expectStatus(422);

      assert.equal(body.errors[0].message, `Cannot set custom field: custom.${readOnlyKey}`);

      const stored = await readMemberAsStaff();
      assert.equal(stored.metafields.custom[readOnlyKey], 'M-001');
    });

    it('leaves a member no way to tell a closed site from a site with no fields', async function () {
      await setAccess(fieldKey, 'none');

      const { body } = await membersAgent.get('/api/member/').expectStatus(200);
      assert.equal(Object.hasOwn(body, 'metafields'), false);
    });

    it('shows a member what was already collected when a field is opened to them', async function () {
      const laterKey = await defineField('Delivery address', { access: 'none' });
      await setValuesAsStaff({ [laterKey]: '1 Main St' });

      const { body: before } = await membersAgent.get('/api/member/').expectStatus(200);
      assert.equal(Object.hasOwn(before.metafields.custom, laterKey), false);

      await setAccess(laterKey, 'read');

      const { body: after } = await membersAgent.get('/api/member/').expectStatus(200);
      assert.equal(after.metafields.custom[laterKey], '1 Main St');
    });

    it('stops showing a member a field that is closed again, and keeps what they wrote', async function () {
      await membersAgent
        .put('/api/member/')
        .body({ metafields: { custom: { [fieldKey]: '11' } } })
        .expectStatus(200);

      await setAccess(fieldKey, 'none');

      const { body } = await membersAgent.get('/api/member/').expectStatus(200);
      assert.equal(Object.hasOwn(body, 'metafields'), false);

      const stored = await readMemberAsStaff();
      assert.equal(stored.metafields.custom[fieldKey], '11');
    });

    it('shows staff every field, whatever a member may do with it', async function () {
      const privateKey = await defineField('Internal note', { access: 'none' });
      await setValuesAsStaff({ [privateKey]: 'Difficult on the phone' });

      const stored = await readMemberAsStaff();
      assert.equal(stored.metafields.custom[privateKey], 'Difficult on the phone');
      assert.equal(stored.metafields.custom[fieldKey], '9');

      const { body } = await adminAgent.get('members/metafields/custom/').expectStatus(200);
      const keys = body.members_metafields.map((field: { key: string }) => field.key);
      assert.ok(keys.includes(privateKey), 'and the definition, in the list they manage');
    });
  });
});
