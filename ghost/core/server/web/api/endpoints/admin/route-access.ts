import { scopesNeeded } from '../../../../auth/policy/scopes';
import type { CallerKind } from '../../../../auth/policy/caller-kinds';
import { reaches, type Declaration } from './declared-routes';

const HEADER = `# Admin API route access

What calling each Admin API route requires and which kinds of caller can reach it, in the order
the routes register. A change to this file in a pull request is a change to who can reach a route.

This file is generated from the declarations in [routes.js](routes.js) and the keys each kind of
caller may hold in [caller-kinds.ts](../../../../auth/policy/caller-kinds.ts). Don't edit it: run
\`pnpm --filter ghost route-access:update\` after changing either.

- **Requires**: \`public\` requires nothing, so anyone may call the route. \`anonymous\` is a
  route for someone who hasn't signed in yet, which refuses an app. Anything else is the
  permission key the caller needs.
- **Finer scope**: a key that a caller held to a list of keys needs as well as the permission. A
  staff user's role doesn't need it.
- **Staff user checked by**: who decides whether a staff user's role allows the call.
  \`standard check\` is the standard permission check, which holds the user's role to the
  permission in **Requires**. \`controller\` is the route's controller, which checks a staff user
  its own way or not at all: the route wrote the key, and the key only decides which kinds of
  caller reach the route.
- **Staff tokens**, **Integration keys**: \`yes\` when a caller of that kind can reach the route,
  and \`any\` when the route reads no credential. A staff user's own session reaches every route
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

/** What the route's row says for a kind of caller: empty when the kind can't reach the route */
function reach(kind: CallerKind, declaration: Declaration): string {
  const { access } = declaration;
  if (!reaches(kind, declaration)) {
    return '';
  }
  if (typeof access === 'string') {
    return 'any';
  }
  return kind === 'app'
    ? scopesNeeded(access.permission, access.finerScope).toReversed().map(code).join(', ')
    : 'yes';
}

/**
 * Writes the routes' declarations, and which kinds of caller reach each, as the Markdown that is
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
      reach('staffToken', declaration),
      reach('integrationKey', declaration),
      reach('app', declaration),
      flag(urlToken),
    ]);
  });
  return [HEADER, row(COLUMNS), row(COLUMNS.map(() => '---')), ...rows, ''].join('\n');
}
