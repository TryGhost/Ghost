import { createMutation } from '../utils/api/hooks';

export interface TeamSsoSignIn {
  /** Where the browser lands after signing in; must be on the admin origin */
  callbackURL: string;
  /** Where it lands, with `?error=CODE`, when sign-in is refused */
  errorCallbackURL: string;
}

export interface TeamSsoRedirect {
  /** The identity provider's sign-in page */
  url: string;
  redirect: true;
}

// Better Auth's native route; the server always uses its one configured provider
export const useStartTeamSso = createMutation<TeamSsoRedirect, TeamSsoSignIn>({
  method: 'POST',
  path: () => '/auth/sign-in/sso',
  body: (payload) => payload,
  retry: false,
});
