import assert from 'node:assert/strict';
import { memberReadPolicy } from '../../../../../core/server/auth/policy/member-read-policy';
import { refuseUnreadable, scopesByKey } from '../../../../../core/server/auth/policy/read-policy';
import type { Principal } from '../../../../../core/server/auth/principal';
import {
  type ParsedFilter,
  type Transform,
  parseCondition,
  refine,
} from '../../../../../core/server/lib/filters';
import { memberFilter } from '../../../../../core/server/models/member-filter';
import {
  expandSegments,
  segmentStep,
} from '../../../../../core/server/services/segments/expansion';

const scopes = scopesByKey(memberFilter, memberReadPolicy);
const readPolicyStep = refuseUnreadable(scopes);

const app = (...held: string[]): Principal => ({
  kind: 'app',
  method: 'app_user_token',
  app: { id: 'app' },
  actingFor: null,
  scopes: held,
});

const user: Principal = {
  kind: 'user',
  method: 'session',
  user: { id: '1', email: 'a@example.com', name: 'A', status: 'active', roles: [] },
};

const refused = (key: string) => ({
  name: 'BadRequestError',
  code: 'FILTER_KEY_REFUSED',
  context: `Filtering by ${key} is not allowed.`,
});

function readBy(principal: Principal, text: string) {
  return refine(parseCondition(text), readPolicyStep, { context: { principal } })?.node;
}

describe('A read policy keyed by table and column', function () {
  it('gives every spelling of a column the scope of its one policy line', function () {
    for (const key of ['tier', 'tiers', 'product', 'products', 'products.slug']) {
      assert.deepEqual(scopes.get(key), ['product:browse'], key);
    }
  });

  it('follows aliases and joins to the columns a key reads', function () {
    assert.deepEqual(scopes.get('email'), ['member:read_email']);
    assert.deepEqual(scopes.get('members.email'), ['member:read_email']);
    assert.deepEqual(scopes.get('email_recipients.member_email'), ['member:read_email']);
    assert.deepEqual(scopes.get('status'), ['member:browse']);
    assert.deepEqual(scopes.get('label'), ['label:browse']);
    assert.deepEqual(scopes.get('subscribed'), ['newsletter:browse']);
    assert.deepEqual(scopes.get('opened_emails.post_id'), ['email:browse', 'member:read_activity']);
    assert.deepEqual(scopes.get('count.active_stripe_customers'), ['member:read_billing']);
    assert.deepEqual(scopes.get('metafields.identity'), ['member:read_custom_fields']);
  });
});

describe('The step built from the policy', function () {
  const scoped = app('member:browse', 'product:browse', 'label:browse');

  it('lets a scoped caller filter by what its scopes read', function () {
    assert.deepEqual(
      readBy(scoped, 'tier:gold+label:vip'),
      parseCondition('tier:gold+label:vip').node,
    );
  });

  it('refuses a scoped caller every spelling of a column it may not read', function () {
    for (const [text, key] of [
      ['email:a@example.com', 'email'],
      ['members.email:a@example.com', 'members.email'],
      ["status:paid+(tier:gold,email:~'example.com')", 'email'],
      ['EMAIL:a@example.com', 'EMAIL'],
    ]) {
      assert.throws(() => readBy(scoped, text), refused(key), text);
    }
  });

  it('leaves a caller with unlimited scopes as it was', function () {
    const text = "email:~'example.com'+tier:gold";
    assert.deepEqual(readBy(user, text), parseCondition(text).node);
    assert.deepEqual(
      refine(parseCondition(text), readPolicyStep, {})?.node,
      parseCondition(text).node,
    );
  });
});

describe('Where the step sits among the member steps', function () {
  const stored = (slug: string, filter: string) => ({
    id: slug,
    name: slug,
    slug,
    filter,
    created_at: new Date(),
    updated_at: new Date(),
  });
  const segments = [stored('gold', 'tier:gold'), stored('reachable', "email:~'example.com'")];
  const readSegments: Transform = (filter) => expandSegments(filter, async () => segments);
  const withSegments = memberFilter.transforms.map((step) =>
    step === segmentStep ? readSegments : step,
  );

  async function resolve(text: string, steps: readonly Transform[]): Promise<ParsedFilter> {
    const context = { context: { principal: app('member:browse', 'product:browse') } };
    let filter = parseCondition(text).node;
    for (const step of steps) {
      filter = await step(filter, context);
    }
    return filter;
  }

  it('reads what a segment stands for once it sits after the segment step', async function () {
    const after = withSegments.flatMap((step) =>
      step === readSegments ? [readSegments, readPolicyStep] : [step],
    );
    assert.deepEqual(
      await resolve('segment:gold', after),
      await resolve('tier:gold', withSegments),
    );
    await assert.rejects(resolve('segment:reachable', after), refused('email'));
  });

  it('cannot tell what a segment reads when it sits before the segment step', async function () {
    await assert.rejects(
      resolve('segment:gold', [readPolicyStep, ...withSegments]),
      refused('segment'),
    );
  });
});
