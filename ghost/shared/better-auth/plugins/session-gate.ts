import type { BetterAuthPlugin, GenericEndpointContext } from 'better-auth';
import { createAuthMiddleware } from 'better-auth/api';
import { constantTimeEqual, makeSignature } from 'better-auth/crypto';
import { ROUTES } from '../routes';
import { allowsUnverifiedSession, recordUnverifiedSession } from './device-verification';
import { staffStatus, type StaffStatuses } from './staff-lifecycle';
import { allowsSetupPath, hasPendingSetup } from './two-factor-setup';
import {
  type CookiePair,
  cookieHeaders,
  cookiePairs,
  decodeCookieValue,
  duplicateOutcome,
} from '../request-cookies';

type Ctx = Pick<GenericEndpointContext, 'context' | 'headers'>;
type Found = Awaited<ReturnType<Ctx['context']['internalAdapter']['findSession']>>;

/**
 * The request's headers without its session cookie, so the endpoint runs
 * anonymous. Other pairs keep their wire form: parseCookies decodes values,
 * which Headers can reject, and drops pairs it can't parse.
 */
export function withoutSessionCookie(ctx: Ctx): Headers {
  const name = ctx.context.authCookies.sessionToken.name;
  return cookieHeaders(cookiePairs(ctx.headers?.get('cookie')).filter((p) => p.name !== name));
}

// The token of a signed cookie value, as getSignedCookie checks it, or null
async function signedToken(raw: string, secret: string): Promise<string | null> {
  const value = decodeCookieValue(raw);
  const dot = value.lastIndexOf('.');
  if (dot < 1) {
    return null;
  }
  const token = value.slice(0, dot);
  const signature = value.slice(dot + 1);
  return constantTimeEqual(signature, await makeSignature(token, secret)) ? token : null;
}

/**
 * The copies of a repeated session cookie that are live sessions here. A
 * sibling host can set the same name on a parent domain (cookie tossing); its
 * token is forged or unknown here, so normally only the real copy is live.
 */
async function liveSessionCopies(ctx: Ctx, copies: CookiePair[]) {
  const live: { copy: CookiePair; token: string; found: NonNullable<Found> }[] = [];
  for (const copy of copies) {
    const token = await signedToken(copy.value, ctx.context.secret);
    const found = token ? await ctx.context.internalAdapter.findSession(token) : null;
    if (token && found && new Date(found.session.expiresAt).getTime() > Date.now()) {
      live.push({ copy, token, found });
    }
  }
  ctx.context.logger.warn(
    `Request sent ${copies.length} session cookies (${duplicateOutcome(live.length)})`,
  );
  return live;
}

// Sign-out revokes every copy signed here, without deciding which is the browser's own
async function revokeSessionCopies(ctx: Ctx, copies: CookiePair[]) {
  const tokens = new Set<string>();
  for (const copy of copies) {
    const token = await signedToken(copy.value, ctx.context.secret);
    if (token) {
      tokens.add(token);
    }
  }
  ctx.context.logger.warn(
    `Sign-out sent ${copies.length} session cookies (${duplicateOutcome(tokens.size)})`,
  );
  if (tokens.size) {
    await ctx.context.internalAdapter.deleteSessions([...tokens]);
  }
}

/**
 * Decides, from one lookup, whether the request's session cookie reaches the
 * endpoint (plan §5.4). Listed first, so it runs before every other plugin's
 * hooks. A session whose user is no longer active (one that outlived a
 * suspension in the create/revoke race) is deleted; an unverified one is
 * anonymous outside device verification and sign-out, or app setup when
 * sign-in held it back for one. Either way the
 * endpoint runs without the cookie, as resolvePrincipal treats it. A repeated
 * session cookie is narrowed to its one live copy first, or the request runs
 * anonymous; sign-out instead revokes every signed copy at once.
 */
export const ghostSessionGate = ({ staffStatuses }: { staffStatuses: StaffStatuses }) =>
  ({
    id: 'ghost-session-gate',
    hooks: {
      before: [
        {
          matcher: (ctx) => !!ctx.headers?.get('cookie'),
          handler: createAuthMiddleware(async (ctx) => {
            const name = ctx.context.authCookies.sessionToken.name;
            const pairs = cookiePairs(ctx.headers?.get('cookie'));
            const copies = pairs.filter((p) => p.name === name);
            if (ctx.path === ROUTES.signOut) {
              // Sign-out deletes a single session itself, so it needs no lookup
              if (copies.length > 1) {
                await revokeSessionCopies(ctx, copies);
                return { context: { headers: withoutSessionCookie(ctx) } };
              }
              return;
            }

            let token: string | false | null;
            let found: Found;
            // Only the chosen copy, when the request sent several
            let headers: Headers | undefined;
            if (copies.length > 1) {
              const [picked, ...others] = await liveSessionCopies(ctx, copies);
              if (!picked || others.length) {
                return { context: { headers: withoutSessionCookie(ctx) } };
              }
              ({ token, found } = picked);
              headers = cookieHeaders(pairs.filter((p) => p.name !== name || p === picked.copy));
            } else {
              token = await ctx.getSignedCookie(name, ctx.context.secret);
              found = token ? await ctx.context.internalAdapter.findSession(token) : null;
            }
            if (!token || !found) {
              return;
            }

            if (!staffStatuses.isActive(staffStatus(found.user))) {
              await ctx.context.internalAdapter.deleteSession(token);
              return { context: { headers: withoutSessionCookie(ctx) } };
            }

            // An additional field Better Auth returns but doesn't type
            const { session } = found;
            const verified = 'verified' in session ? session.verified : undefined;
            if (
              verified === true ||
              ((await hasPendingSetup(ctx, session))
                ? allowsSetupPath(ctx.path)
                : allowsUnverifiedSession(ctx.path))
            ) {
              return headers && { context: { headers } };
            }
            await recordUnverifiedSession(ctx, session);
            return { context: { headers: withoutSessionCookie(ctx) } };
          }),
        },
      ],
    },
  }) satisfies BetterAuthPlugin;
