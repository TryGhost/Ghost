import { NamespaceSchema } from '@tryghost/metafield-types/identity';
import type { HoldsCheck } from '../../core/server/auth/policy/capabilities';
import type { Principal } from '../../core/server/auth/principal';

const {
  holds,
}: typeof import('../../core/server/auth/policy/capabilities') = require('../../core/server/auth/policy/capabilities');

export const SHOP = NamespaceSchema.parse('shop');

export const SHOP_INSTALLATION = '6600000000000000000000f1';

/** The capability an installed app's scopes give it over its own `shop` namespace. */
export const SHOP_CAPABILITY = 'shop:manage';

const shopApp: Principal = {
  kind: 'app',
  method: 'oauth_client_credentials',
  app: { id: SHOP_INSTALLATION },
  actingFor: null,
  scopes: [SHOP_CAPABILITY],
};

/** What the installed app that manages `shop` holds, acting on its own. */
export const SHOP_APP: HoldsCheck = (key) => holds(shopApp, key);

/**
 * Registers `shop` as an installed app's namespace on members until the returned function takes it
 * away. The app manages it, staff who may see members read it and those who may edit them write
 * its values, and a member sees it, but each field decides what they may do with it. Nothing
 * defines a field there through the API yet, so a test writes the app's fields straight to the
 * table.
 */
export function registerShop(): () => void {
  const metafields: typeof import('../../core/server/services/members-metafields') = require('../../core/server/services/members-metafields');
  const { namespaces } = metafields.booted();
  namespaces.register({
    namespace: SHOP,
    limits: [],
    policy: [
      { holds: SHOP_CAPABILITY, level: 'manage' },
      { holds: 'member:browse', level: 'read' },
      { holds: 'member_metafield:read', level: 'read' },
    ],
    fieldDefaults: [
      { holds: 'member:edit', level: 'write' },
      { holds: 'member:browse', level: 'read' },
    ],
  });
  return () => namespaces.unregister(SHOP);
}
