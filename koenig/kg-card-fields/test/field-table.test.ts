import assert from 'assert/strict';
import { DEFAULT_NODES } from '@tryghost/kg-default-nodes';
import { CARD_FIELDS, withCardFieldSlots } from '../src/index.js';

// The table is keyed by node type and field name as plain strings, so a typo
// would leave a card without its field and nothing else would say so.
describe('CARD_FIELDS', function () {
  const cardClasses = new Map(
    DEFAULT_NODES.filter(
      (node): node is Extract<typeof node, { getType(): string }> => 'getType' in node,
    ).map((node) => [node.getType(), node]),
  );

  for (const [type, fields] of Object.entries(CARD_FIELDS)) {
    it(`${type}: is a card, and each field is one of its properties`, function () {
      const cardClass = cardClasses.get(type) as
        | { getPropertyDefaults?: () => Record<string, unknown> }
        | undefined;
      assert.ok(cardClass, `no node of type ${type}`);
      const properties = cardClass.getPropertyDefaults?.() ?? {};
      for (const name of Object.keys(fields)) {
        assert.ok(name in properties, `${type} has no property ${name}`);
      }
    });
  }

  it('gives a card class its fields', function () {
    const Callout = withCardFieldSlots(
      cardClasses.get('callout') as new () => object,
      CARD_FIELDS.callout,
    );
    assert.equal(Callout.cardFields, CARD_FIELDS.callout);
    assert.equal(Callout.getType(), 'callout');
  });
});
