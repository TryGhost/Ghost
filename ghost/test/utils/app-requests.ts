import type { AppPermissionKey } from '@tryghost/app-contracts';
import { checkAdminApiRequest, type FetchMethod } from '@tryghost/app-contracts/bridge';

const API_ROOT = new URL('https://site.example/ghost/api/admin/');

/** A request as an app asks Admin's bridge to make it: a path within the Admin API. */
interface AppRequest {
  method: FetchMethod;
  /** As an app writes it, from the API's root: `/posts/?limit=5` */
  path: string;
  body?: unknown;
}

interface AppAnswer {
  status: number;
  body: any;
}

type Agent = Record<string, (path: string) => any>;

/**
 * Sends requests to the Admin API with an app's token, for an app approved for `scopes`, through
 * Admin's bridge's check, as Admin sends them.
 */
export function appRequests(agent: Agent, token: string, scopes: readonly AppPermissionKey[]) {
  async function send(method: FetchMethod, path: string, body: unknown): Promise<AppAnswer> {
    let request = agent[method.toLowerCase()](path.replace(/^\//, '')).header(
      'Authorization',
      `Bearer ${token}`,
    );
    if (body !== undefined) {
      request = request.body(body);
    }
    const response = await request;
    return { status: response.statusCode, body: response.body };
  }

  return {
    /** As Admin sends it: refused by the bridge, or the server's answer to what the bridge sent. */
    async bridged({
      method,
      path,
      body,
    }: AppRequest): Promise<AppAnswer | { refused: 'invalid_path' | 'blocked' }> {
      const checked = checkAdminApiRequest(
        { path, method, body: body === undefined ? undefined : JSON.stringify(body) },
        API_ROOT,
        new Set(scopes),
      );
      if (checked.problem) {
        return { refused: checked.problem };
      }
      return send(method, `${checked.pathname}${checked.url.search}`, body);
    },
  };
}
