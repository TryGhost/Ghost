import type { RequestHandler } from 'express';
import {
  createPrincipalResolver,
  fromApiKey,
  fromMembersToken,
  legacyAdminApi,
  unlessKeyed,
} from './resolve-principal';
import session from './session';
import { unlessAppToken } from './app-token';
import { findActiveStaffUser } from './staff-users';
import apiKeyAuth from './api-key';
import * as members from './members';
import { getBetterAuth } from '../../legacy-registry/better-auth';

export interface Authenticate {
  authenticateAdminApi: RequestHandler[];
  authenticateAdminApiWithUrl: RequestHandler[];
  authenticateContentApi: RequestHandler[];
}

// Its Req type requires req.session, but the session service loads it itself
const sessionAuthenticate = session.authenticate as unknown as RequestHandler;

// Each chain sets req.auth from what its key and session middleware resolved
const legacy: Authenticate = {
  authenticateAdminApi: [
    apiKeyAuth.admin.authenticate,
    unlessKeyed(sessionAuthenticate),
    legacyAdminApi,
  ],
  authenticateAdminApiWithUrl: [apiKeyAuth.admin.authenticateWithUrl, fromApiKey('admin_api_key')],

  authenticateContentApi: [
    apiKeyAuth.content.authenticateContentApiKey,
    fromApiKey('content_api_key'),
    members.authenticateMembersToken,
    fromMembersToken,
  ],
};

// Under auth:engine better-auth the key middleware still verifies keys, then
// resolvePrincipal sets req.auth and replaces the legacy session lookup
function createBetterAuth(): Authenticate {
  // Better Auth loads only under its engine
  const { fromNodeHeaders } = require('better-auth/node');
  const urlUtils = require('../../shared/url-utils').default;

  const resolver = createPrincipalResolver({
    getSession(headers) {
      // Read per call: this module can load before boot registers the instance
      return getBetterAuth().api.getSession({ headers: fromNodeHeaders(headers) });
    },
    getOriginOfRequest: session.getOriginOfRequest,
    getAdminOrigin: () => urlUtils.getAdminOrigin(),
    findActiveUser: findActiveStaffUser,
  });

  return {
    // `gateAppRequests` authenticates an app's token before any route runs, so the key check
    // and the staff session skip an app's request
    authenticateAdminApi: [
      unlessAppToken(apiKeyAuth.admin.authenticate),
      unlessAppToken(resolver.adminApi),
    ],
    authenticateAdminApiWithUrl: [apiKeyAuth.admin.authenticateWithUrl, resolver.adminApiWithUrl],
    authenticateContentApi: [
      apiKeyAuth.content.authenticateContentApiKey,
      resolver.contentApi,
      members.authenticateMembersToken,
      fromMembersToken,
    ],
  };
}

// Chosen once at load, like the handler mount in the Admin API app
const authenticate: Authenticate = require('./index').isBetterAuth ? createBetterAuth() : legacy;

export default authenticate;
