import { APP_PERMISSION_KEYS } from '@tryghost/app-contracts';
import { scopesNeeded } from '../../../../auth/policy/scopes';
import type { Principal, UserView } from '../../../../auth/principal';
import { accessRefusal, type Declaration } from './declared-routes';

const HEADER = `# Admin API route access

What calling each Admin API route requires and which principals' scopes allow it, in the order
the routes register. A change to this file in a pull request is a change to who can reach a route.

This file is generated from the declarations in [routes.js](routes.js) and the scopes a staff
access token, an integration's Admin API key and an app come with in
[method-scopes.ts](../../../../auth/policy/method-scopes.ts). Don't edit it: run
\`pnpm --filter ghost route-access:update\` after changing either.

- **Requires**: \`public\` requires nothing, so anyone may call the route. \`anonymous\` is a
  route for someone who hasn't signed in yet, which refuses an app. Anything else is the
  permission key the principal needs.
- **Finer scope**: a key that a scoped principal needs in its scopes as well as the permission. A
  staff user's role doesn't need it.
- **Staff user checked by**: who decides whether a staff user's role allows the call.
  \`standard check\` is the standard permission check, which holds the user's role to the
  permission in **Requires**. \`controller\` is the route's controller, which checks a staff user
  its own way or not at all: the route wrote the key, and the key is only checked against a
  principal's scopes.
- **Staff tokens**, **Integration keys**: \`yes\` when the scopes a staff access token or an
  integration's Admin API key comes with allow the route, and \`any\` when the route reads no
  credential. A staff user's own session reaches every route
  but those marked **URL token**.
- **Apps**: the scopes an app must have been approved for to reach the route, or \`any\` when
  every app can.
- **URL token**: the route reads only the token in the URL, which a staff token or an integration
  key signs. A staff user's own session doesn't reach the route.
`;

const COLUMNS = [
  'Method',
  'Path',
  'Requires',
  'Finer scope',
  'Staff user checked by',
  'Staff tokens',
  'Integration keys',
  'Apps',
  'URL token',
];

const STAFF_CHECK = { standard: 'standard check', controller: 'controller' };

const code = (value: string) => `\`${value}\``;
const flag = (value: boolean) => (value ? 'yes' : '');
const row = (cells: string[]) => `| ${cells.join(' | ')} |`.replace(/ +\|/g, ' |');

const owner: UserView = {
  id: 'owner',
  email: 'owner@example.com',
  name: 'Owner',
  status: 'active',
  roles: [{ id: 'owner', name: 'Owner' }],
};
const apiKey = { id: 'key', type: 'admin', role: null };

// One principal per column, each with only the scopes its method comes with, so a column says
// what the route's own check decides
const staffToken: Principal = {
  kind: 'user',
  method: 'staff_token',
  user: owner,
  apiKey: { ...apiKey, user_id: owner.id, integration_id: null },
};
const integrationKey: Principal = {
  kind: 'integration',
  method: 'admin_api_key',
  apiKey: { ...apiKey, user_id: null, integration_id: 'integration' },
  integration: null,
};
/** An app approved for every scope an app can be approved for */
const app: Principal = {
  kind: 'app',
  method: 'app_user_token',
  app: { id: 'installation' },
  actingFor: owner,
  scopes: APP_PERMISSION_KEYS,
};

/** What the route's row says for a principal: empty when the route's check refuses it */
function reach(principal: Principal, declaration: Declaration): string {
  const { access } = declaration;
  if (accessRefusal(declaration, principal)) {
    return '';
  }
  if (typeof access === 'string') {
    return 'any';
  }
  return principal.kind === 'app'
    ? scopesNeeded(access.permission, access.finerScope).toReversed().map(code).join(', ')
    : 'yes';
}

/**
 * Writes the routes' declarations, and which principals' scopes allow each, as the Markdown that is
 * checked in as route-access.md, where a pull request shows a change to who can call a route.
 */
export function formatRouteAccess(declarations: Declaration[]): string {
  const rows = declarations.map((declaration) => {
    const { method, path, access, urlToken } = declaration;
    return row([
      method,
      code(path),
      code(typeof access === 'string' ? access : access.permission),
      typeof access !== 'string' && access.finerScope ? code(access.finerScope) : '',
      typeof access === 'string' ? '' : STAFF_CHECK[access.staffCheck],
      reach(staffToken, declaration),
      reach(integrationKey, declaration),
      reach(app, declaration),
      flag(urlToken),
    ]);
  });
  return [HEADER, row(COLUMNS), row(COLUMNS.map(() => '---')), ...rows, ''].join('\n');
}
