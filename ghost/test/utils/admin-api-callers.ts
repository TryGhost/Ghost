import {
  ANONYMOUS,
  applyPrincipal,
  userView,
  type AuthenticatedRequest,
  type Principal,
  type PrincipalModels,
} from '../../core/server/auth/principal';
import { principalFromApiKey } from '../../core/server/auth/resolve-principal';

/** Who made a request, as Admin API authentication resolves it */
export interface Caller {
  principal: Principal;
  /** The models authentication leaves on `req.user` and `req.api_key` */
  models: PrincipalModels;
}

const model = <T extends object>(attrs: Record<string, unknown>, extra?: T) => ({
  id: String(attrs.id),
  get: (key: string) => attrs[key],
  ...extra,
});

const staffUser = model(
  {
    id: 'user-1',
    email: 'staff@example.com',
    name: 'Staff',
    status: 'active',
    last_seen: Date.now(),
  },
  { relations: { roles: { models: [model({ id: 'role-1', name: 'Administrator' })] } } },
);
const staffKey = model({ id: 'key-1', type: 'admin', user_id: 'user-1' });
const integrationKey = model(
  { id: 'key-2', type: 'admin', integration_id: 'integration-1' },
  {
    relations: {
      integration: model({ id: 'integration-1', type: 'custom', slug: 'an-integration' }),
    },
  },
);

export const anonymous: Caller = { principal: ANONYMOUS, models: {} };

export const session: Caller = {
  principal: { kind: 'user', method: 'session', user: userView(staffUser) },
  models: { user: staffUser },
};

export const staffToken: Caller = {
  principal: principalFromApiKey(staffKey, staffUser, 'admin_api_key'),
  models: { user: staffUser, apiKey: staffKey },
};

export const integration: Caller = {
  principal: principalFromApiKey(integrationKey, null, 'admin_api_key'),
  models: { apiKey: integrationKey },
};

/** An app holding `scopes`, acting for the staff user unless `userless` */
export const app = (scopes: string[], { userless = false } = {}): Caller => ({
  principal: {
    kind: 'app',
    method: 'app_user_token',
    app: { id: 'installation-1' },
    actingFor: userless ? null : userView(staffUser),
    scopes,
  },
  models: userless ? {} : { user: staffUser },
});

/** Leaves the caller on the request, as the authentication middleware does */
export function authenticateAs(req: AuthenticatedRequest, caller: Caller): void {
  applyPrincipal(req, caller.principal, caller.models);
}
