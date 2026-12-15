import type { BetterAuthPlugin } from 'better-auth';
import { createAuthMiddleware } from 'better-auth/api';
import { parseCookies } from 'better-auth/cookies';
import { ROUTES } from '../routes';

export type StaleCookie = { name: string; path: string };

const CLEARING_PATHS: string[] = [ROUTES.signOut, ROUTES.deviceVerificationVerify];

/**
 * Expires Ghost's cookies under the name prefix no longer in use: a URL change
 * that switches between `__Secure-` and `__Host-` leaves them behind, still
 * holding a live session. Runs where Ghost's cookies change anyway: any new
 * session, device verification and sign-out.
 */
export const ghostStaleCookies = (stale: StaleCookie[]) =>
  ({
    id: 'ghost-stale-cookies',
    options: { stale },
    hooks: {
      after: [
        {
          matcher: (ctx) => stale.length > 0 && !!ctx.headers?.get('cookie'),
          handler: createAuthMiddleware(async (ctx) => {
            if (!ctx.context.newSession && !CLEARING_PATHS.includes(ctx.path)) {
              return;
            }
            const sent = parseCookies(ctx.headers?.get('cookie') ?? '');
            for (const { name, path } of stale) {
              if (sent.has(name)) {
                // Both prefixes need Secure; a `__Host-` entry's path is `/`
                ctx.setCookie(name, '', {
                  path,
                  secure: true,
                  httpOnly: true,
                  sameSite: 'none',
                  maxAge: 0,
                });
              }
            }
          }),
        },
      ],
    },
  }) satisfies BetterAuthPlugin;
