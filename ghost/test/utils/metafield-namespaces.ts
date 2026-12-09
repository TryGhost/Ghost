import { NamespaceSchema } from '@tryghost/metafield-types/identity';

const SHOP = NamespaceSchema.parse('shop');

/**
 * Registers `shop` as an installed app's namespace on members that grants Ghost its values, as an
 * app that shares its fields with the publisher would, until the returned function takes it away.
 * Nothing defines a field there through the API yet, so a test writes the app's fields straight to
 * the table.
 */
export function registerShop(): () => void {
  const metafields: typeof import('../../core/server/services/members-metafields') = require('../../core/server/services/members-metafields');
  const {
    GHOST,
  }: typeof import('../../core/server/services/members-metafields/metafields/parties') = require('../../core/server/services/members-metafields/metafields/parties');
  const { namespaces } = metafields.booted();
  namespaces.register({
    namespace: SHOP,
    owner: { kind: 'app', installationId: '6600000000000000000000f1' },
    limits: [],
    grants: [{ party: GHOST, level: 'write' }],
  });
  return () => namespaces.unregister(SHOP);
}
