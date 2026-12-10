import type { RequestHandler } from 'express';
import {
  createPrincipalResolver,
  fromApiKey,
  legacyAdminApi,
  unlessKeyed,
} from './resolve-principal';
import session from './session';
import { appTokenAuthentication, refuseAppToken, unlessAppToken } from './app-token';
import { findActiveStaffUser } from './staff-users';
import apiKeyAuth from './api-key';
import * as members from './members';
import { getBetterAuth } from '../../legacy-registry/better-auth';

export interface Authenticate {
  /**
   * Runs ahead of everything in the Admin API, so an app's token is read once and an app is
   * known wherever the request goes next
   */
  authenticateAppToken: RequestHandler;
  authenticateAdminApi: RequestHandler[];
  authenticateAdminApiWithUrl: RequestHandler[];
  authenticateContentApi: RequestHandler[];
}

// Its Req type requires req.session, but the session service loads it itself
const sessionAuthenticate = session.authenticate as unknown as RequestHandler;

// Each chain sets req.auth from what its key and session middleware resolved
const legacy: Authenticate = {
  // The legacy engine issues apps no tokens
  authenticateAppToken: refuseAppToken,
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
    authenticateAppToken: appTokenAuthentication(),
    // An app's token is authenticated before any route runs, so the key check, the staff session
    // and the token in the URL skip an app's request
    authenticateAdminApi: [
      unlessAppToken(apiKeyAuth.admin.authenticate),
      unlessAppToken(resolver.adminApi),
    ],
    authenticateAdminApiWithUrl: [
      unlessAppToken(apiKeyAuth.admin.authenticateWithUrl),
      unlessAppToken(resolver.adminApiWithUrl),
    ],
    authenticateContentApi: [
      apiKeyAuth.content.authenticateContentApiKey,
      resolver.contentApi,
      members.authenticateMembersToken,
    ],
  };
}

// Chosen once at load, like the handler mount in the Admin API app
const authenticate: Authenticate = require('./index').isBetterAuth ? createBetterAuth() : legacy;

export default authenticate;
